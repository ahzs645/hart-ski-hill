/**
 * The ride's own picture, in three.js on the page's canvas: the snow, the trees, the village and
 * lifts, the sky and light, the rider, the marks and spray, and the finishing pass. It is told
 * what to draw through `RideRenderer` and works nothing out about the ride.
 */

import * as THREE from 'three';
import { ROUTE_COLOR } from '../../map/mapRenderer';
import { Rider, type Gear } from '../rider';
import {
  RIDE_LENS,
  type Point3,
  type RideConditions,
  type RideRenderer,
  type RideRendererSetup,
  type RiderPose,
  type RideViewpoint,
} from '../rideRenderer';
import { Atmosphere } from './atmosphere';
import { Forest } from './forest';
import { createGround, type RideGroundMesh } from './ground';
import type { RunField } from './runField';
import { Precipitation } from './precipitation';
import { RideLight } from './light';
import { PostPipeline } from './post';
import { createSky } from './sky';
import { SnowSpray } from './spray';
import { SnowTracks } from './tracks';
import { createHouses, createLifts, createRunFurniture, houseFootprints } from './village';

/** The rider's chest above their feet: what the trees are kept clear of. */
const CHEST_M = 0.9;

export class RideStage implements RideRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(RIDE_LENS.verticalFovDegrees, 1, RIDE_LENS.nearM, 16000);
  private readonly rider = new Rider();
  private readonly light: RideLight;
  private readonly sky: THREE.Mesh;
  private readonly post: PostPipeline;
  private readonly spray = new SnowSpray();
  private readonly tracks: SnowTracks;
  private readonly forest: Forest;
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private readonly chest = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private routeLine: THREE.Line | null = null;
  private readonly atmosphere = new Atmosphere();
  private readonly ground: RideGroundMesh;
  private readonly precipitation = new Precipitation();
  private readonly bakedSun = new THREE.Vector3();
  private lastDraw = 0;
  /** Where the ground's tiles were last brought up to date in one go. */
  private readonly groundAt = new THREE.Vector2(Infinity, Infinity);

  constructor({ canvas, hill, world, lowPower, conditions }: RideRendererSetup) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;

    // The conditions first, so the ground's shadows are baked once, for the sun they ask for.
    if (conditions) this.atmosphere.set(conditions);
    this.bakedSun.copy(this.atmosphere.sunDir);
    this.post = new PostPipeline(this.renderer, { contactShading: !lowPower, samples: lowPower ? 2 : 4 }, this.atmosphere);
    this.light = new RideLight(this.scene, lowPower ? 2048 : 4096, this.atmosphere);
    this.light.apply(this.atmosphere);
    this.sky = createSky(14000, this.atmosphere);
    this.tracks = lowPower ? new SnowTracks(512, 0.08) : new SnowTracks(1024, 0.045);

    this.ground = createGround(hill, {
      field: world.field,
      shapes: world.shapes,
      trees: world.trees,
      tracks: this.tracks,
      paintSize: lowPower ? 1024 : 2048,
      atmosphere: this.atmosphere,
    });
    this.scene.add(
      this.sky,
      this.ground,
      createHouses(houseFootprints(hill), hill.land),
      createLifts(hill),
      createRunFurniture(hill),
      this.rider.group,
      this.spray.points,
    );
    this.forest = new Forest(world.trees, hill.land, { nearM: lowPower ? 70 : 130, farM: lowPower ? 900 : 2600 });
    this.scene.add(this.forest.group, this.precipitation.group);
    this.applyConditions();
  }

  setConditions(conditions: RideConditions): void {
    if (!this.atmosphere.set(conditions)) return;
    this.applyConditions();
    // The long shadows past the live ones are baked for one sun: bake them again when it has moved.
    if (this.atmosphere.sunDir.distanceTo(this.bakedSun) > 1e-4 && this.atmosphere.sunDir.y > 0.005) {
      this.ground.rebakeSun(this.atmosphere.sunDir);
      this.bakedSun.copy(this.atmosphere.sunDir);
    }
  }

  private applyConditions(): void {
    const { atmosphere } = this;
    this.light.apply(atmosphere);
    this.renderer.toneMappingExposure = atmosphere.exposure;
    this.spray.setLight(atmosphere.litShare);
    // Flakes and drops catch what light there is: never darker than a dim grey, even by night.
    this.precipitation.set(
      atmosphere.weather,
      new THREE.Color().copy(atmosphere.skyLight).multiplyScalar(Math.max(0.5, atmosphere.skyIntensity / 1.75)),
    );
    const rim = this.ground.getObjectByName('rim') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | undefined;
    rim?.material.color.copy(atmosphere.haze).lerp(atmosphere.horizon, 0.5);
  }

  setField(field: RunField): void {
    this.ground.setField(field);
  }

  setGear(gear: Gear): void {
    this.rider.setGear(gear);
  }

  showRider(shown: boolean): void {
    this.rider.group.visible = shown;
  }

  setRoute(line: readonly Point3[] | null): void {
    if (this.routeLine) {
      this.scene.remove(this.routeLine);
      this.routeLine.geometry.dispose();
      (this.routeLine.material as THREE.Material).dispose();
      this.routeLine = null;
    }
    if (!line || line.length < 2) return;
    const geometry = new THREE.BufferGeometry().setFromPoints(line.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
    this.routeLine = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: ROUTE_COLOR }));
    this.routeLine.name = 'route';
    this.scene.add(this.routeLine);
  }

  poseRider(pose: RiderPose, dt: number): void {
    const { x, y, z } = pose.normal;
    this.rider.update({ ...pose, normal: this.normal.set(x, y, z) }, dt);
  }

  moveTracks(x: number, z: number): void {
    this.tracks.moveTo(x, z);
  }

  pressTrack(ax: number, az: number, bx: number, bz: number, halfWidthM: number, depth: number): void {
    this.tracks.press(ax, az, bx, bz, halfWidthM, depth);
  }

  clearTracks(): void {
    this.tracks.clear();
  }

  throwSnow(x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number): void {
    this.spray.emit(x, y, z, vx, vy, vz, sizeM);
  }

  stepSnow(dt: number): void {
    this.spray.update(dt);
  }

  clearSnow(): void {
    this.spray.clear();
  }

  draw({ eye, target, rider, riderInView }: RideViewpoint): void {
    this.camera.position.set(eye.x, eye.y, eye.z);
    this.camera.lookAt(this.target.set(target.x, target.y, target.z));
    this.sky.position.copy(this.camera.position);
    this.light.follow(rider.x, rider.y, rider.z);
    // A jump to another place (a respawn, a new run) brings every tile up to date at once.
    const jumped = Math.hypot(rider.x - this.groundAt.x, rider.z - this.groundAt.y) > 200;
    this.ground.follow(rider.x, rider.z, jumped);
    this.groundAt.set(rider.x, rider.z);
    this.forest.update(rider.x, rider.z);
    this.forest.keepInSight(this.camera, riderInView ? this.chest.set(rider.x, rider.y + CHEST_M, rider.z) : null);
    const now = performance.now();
    this.precipitation.update(this.camera.position, this.lastDraw ? Math.min(0.1, (now - this.lastDraw) / 1000) : 0);
    this.lastDraw = now;
    this.post.render(this.scene, this.camera);
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.post.setSize(width, height, pixelRatio);
    this.spray.setViewport(height * pixelRatio, this.camera.fov);
  }

  lighten(): boolean {
    if (!this.post.contactShading) return false;
    this.post.contactShading = false;
    return true;
  }

  dispose(): void {
    this.scene.traverse((part) => {
      if (!(part instanceof THREE.Mesh || part instanceof THREE.Line || part instanceof THREE.Points)) return;
      part.geometry.dispose();
      for (const material of [part.material].flat()) material.dispose();
    });
    this.tracks.texture.dispose();
    this.precipitation.dispose();
    this.post.dispose();
    this.renderer.dispose();
    // A page that opens and closes the ride would run out of contexts waiting for the browser to free this one.
    this.renderer.forceContextLoss();
  }
}

export const createRideStage = (setup: RideRendererSetup): RideRenderer => new RideStage(setup);
