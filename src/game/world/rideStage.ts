/**
 * The ride's own picture, in three.js on the page's canvas: the snow, the trees, the village and
 * lifts, the sky and light, the rider, the marks and spray, and the finishing pass. It is told
 * what to draw through `RideRenderer` and works nothing out about the ride.
 */

import * as THREE from 'three';
import { ROUTE_COLOR } from '../../map/mapRenderer';
import { Rider, type Gear } from '../rider';
import { MOBILE_FARTHEST_M, MOBILE_START, type RideDetail } from '../rideQuality';
import {
  RIDE_LENS,
  type BareCrown,
  type Point3,
  type RideConditions,
  type RideRenderer,
  type RideRendererSetup,
  type RiderPose,
  type RideViewpoint,
  type RideWorld,
} from '../rideRenderer';
import { Atmosphere } from './atmosphere';
import { cutAllInstances } from './cells';
import { Forest } from './forest';
import { createFurniture } from './furniture';
import { createGround, type RideGroundMesh } from './ground';
import { Headlamp } from './headlamp';
import type { RunField } from './runField';
import { Precipitation } from './precipitation';
import { RideLight } from './light';
import { NightLights } from './nightLights';
import { OtherPeople } from './otherPeople';
import { PostPipeline } from './post';
import { createSky } from './sky';
import { SnowSpray } from './spray';
import type { Sight, SnowKind } from './sprayPuffs';
import { Stars } from './stars';
import { SnowTracks } from './tracks';
import { MovingLifts } from './lifts/carriers';
import { createLifts } from './lifts/lifts';
import { createHouses, createRunFurniture, houseFootprints } from './village';

/** The rider's chest above their feet: what the trees are kept clear of. */
const CHEST_M = 0.9;
/** How far the sun moves before the long shadows are baked for it again: about half a degree, two minutes of a real day. */
const BAKE_AGAIN = 0.008;

/** The marker poles of a mountain are drawn by cells of this side, those in view only. */
const POLE_CELL_M = 350;

/** A lift's rope is never drawn thinner than this, pixels. */
const ROPE_PX = 1.25;

export class RideStage implements RideRenderer {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(RIDE_LENS.verticalFovDegrees, 1, RIDE_LENS.nearM, 16000);
  private readonly rider = new Rider();
  private readonly light: RideLight;
  private readonly sky: THREE.Mesh;
  private readonly post: PostPipeline;
  private readonly lamp: Headlamp;
  private readonly stars = new Stars(13500);
  private readonly spray: SnowSpray;
  private readonly wind = { x: 0, z: 0 };
  private lightened = false;
  private mistSkipped = false;
  private readonly tracks: SnowTracks;
  private readonly forest: Forest;
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private readonly chest = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private routeLine: THREE.Line | null = null;
  private readonly moving: MovingLifts;
  private readonly night: NightLights;
  private readonly people: OtherPeople;
  private readonly world: RideWorld;
  /** Metres a lift's rope is drawn wide at least, for each metre away. */
  private readonly ropeLeast = { value: 0 };
  private readonly atmosphere = new Atmosphere();
  private readonly ground: RideGroundMesh;
  private readonly precipitation: Precipitation;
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

    this.lamp = new Headlamp(lowPower ? 512 : 1024);
    this.spray = new SnowSpray(this.lamp.uniforms);
    this.precipitation = new Precipitation(this.lamp.uniforms);

    // The conditions first, so the ground's shadows are baked once, for the sun they ask for.
    this.atmosphere.set(conditions);
    this.stars.set(conditions);
    this.bakedSun.copy(this.atmosphere.sunDir);
    this.post = new PostPipeline(this.renderer, { contactShading: !lowPower, samples: lowPower ? 2 : 4 }, this.atmosphere);
    this.light = new RideLight(this.scene, lowPower ? MOBILE_START.shadowSize : 4096, this.atmosphere);
    this.light.apply(this.atmosphere);
    this.sky = createSky(14000, this.atmosphere);
    this.tracks = lowPower ? new SnowTracks(512, 0.08) : new SnowTracks(1024, 0.045);

    this.night = lowPower
      ? new NightLights(hill, world, 3, 1024, this.atmosphere.uniforms.uHazeM)
      : new NightLights(hill, world, 6, 2048, this.atmosphere.uniforms.uHazeM);
    this.ground = createGround(hill, {
      field: world.field,
      shapes: world.shapes,
      trees: world.trees,
      tracks: this.tracks,
      paintSize: lowPower ? 1024 : 2048,
      atmosphere: this.atmosphere,
      pools: this.night.uniforms,
    });
    this.moving = new MovingLifts(world, this.night.material);
    this.world = world;
    this.people = lowPower ? new OtherPeople(18, 20) : new OtherPeople(48, 45);
    const alongRuns = createRunFurniture(hill);
    cutAllInstances(alongRuns, POLE_CELL_M);
    this.scene.add(
      this.sky,
      this.stars.points,
      this.lamp.group,
      this.night.group,
      this.ground,
      createHouses(houseFootprints(hill), hill.land),
      createLifts(hill, world.lifts, this.ropeLeast),
      this.moving.group,
      this.people.group,
      alongRuns,
      createFurniture(hill, world),
      this.rider.group,
      this.spray.points,
    );
    this.forest = lowPower
      ? new Forest(world.trees, hill.land, MOBILE_START, MOBILE_FARTHEST_M)
      : new Forest(world.trees, hill.land, { nearM: 130, farM: 2600 });
    this.scene.add(this.forest.group, this.precipitation.group);
    this.applyConditions(conditions);
  }

  setConditions(conditions: RideConditions): void {
    if (!this.atmosphere.set(conditions)) return;
    this.stars.set(conditions);
    this.applyConditions(conditions);
    // The long shadows past the live ones are baked for one sun: bake them again when it has moved enough to see.
    if (this.atmosphere.sunDir.distanceTo(this.bakedSun) > BAKE_AGAIN && this.atmosphere.sunDir.y > 0.005) {
      this.ground.rebakeSun(this.atmosphere.sunDir);
      this.bakedSun.copy(this.atmosphere.sunDir);
    }
  }

  setDress(): void {
    this.night.build();
    this.moving.build();
  }

  private applyConditions(conditions: RideConditions): void {
    const { atmosphere } = this;
    this.night.setConditions(conditions);
    this.moving.lit = this.night.lit;
    this.light.apply(atmosphere);
    this.renderer.toneMappingExposure = atmosphere.exposure;
    this.spray.setLight(atmosphere.litShare, atmosphere.sunDir);
    // Flakes and drops catch what light there is: never darker than a dim grey, even by night.
    this.precipitation.set(
      atmosphere.weather,
      new THREE.Color().copy(atmosphere.skyLight).multiplyScalar(Math.max(0.5, atmosphere.skyIntensity / 1.75)),
    );
    const rim = this.ground.getObjectByName('rim') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | undefined;
    rim?.material.color.copy(atmosphere.haze).lerp(atmosphere.horizon, 0.5);
  }

  setBare(crowns: readonly BareCrown[]): void {
    this.forest.setBare(crowns);
  }

  setField(field: RunField): void {
    this.ground.setField(field);
  }

  setGear(gear: Gear): void {
    this.rider.setGear(gear);
  }

  showRider(shown: boolean, headless = false): void {
    this.rider.group.visible = shown;
    this.rider.figure.setHeadless(headless, true);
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

  throwSnow(x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number, kind?: SnowKind): void {
    // On a machine that has had to give up finish, half the mist is thrown: it is what costs most to draw.
    if (this.lightened && (kind ?? 'mist') === 'mist' && (this.mistSkipped = !this.mistSkipped)) return;
    this.spray.emit(x, y, z, vx, vy, vz, sizeM, kind);
  }

  stepSnow(dt: number, sight?: Sight, wind?: { x: number; z: number }): void {
    if (wind) Object.assign(this.wind, { x: wind.x, z: wind.z });
    this.spray.update(dt, sight, wind);
  }

  clearSnow(): void {
    this.spray.clear();
  }

  draw(view: RideViewpoint): void {
    const { eye, target, rider, riderInView, fovDegrees = RIDE_LENS.verticalFovDegrees, nearM = RIDE_LENS.nearM, rollDegrees = 0, lamp } = view;
    const others = this.world.others.shown(view, this.people.most);
    this.people.update(others);
    this.moving.update(view, others.towed);
    if (Math.abs(this.camera.fov - fovDegrees) > 0.02 || this.camera.near !== nearM) {
      this.camera.fov = fovDegrees;
      this.camera.near = nearM;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.set(eye.x, eye.y, eye.z);
    this.camera.lookAt(this.target.set(target.x, target.y, target.z));
    if (rollDegrees) this.camera.rotateZ((-rollDegrees * Math.PI) / 180);
    this.sky.position.copy(this.camera.position);
    this.stars.follow(this.camera.position, performance.now() / 1000);
    this.lamp.set(lamp);
    this.night.update(rider);
    this.light.follow(rider.x, rider.y, rider.z);
    // A jump to another place (a respawn, a new run) brings every tile up to date at once.
    const jumped = Math.hypot(rider.x - this.groundAt.x, rider.z - this.groundAt.y) > 200;
    this.ground.follow(rider.x, rider.z, jumped);
    this.groundAt.set(rider.x, rider.z);
    this.forest.update(rider.x, rider.z);
    this.forest.keepInSight(this.camera, riderInView ? this.chest.set(rider.x, rider.y + CHEST_M, rider.z) : null);
    this.forest.cull(this.camera);
    const now = performance.now();
    this.precipitation.update(this.camera.position, this.lastDraw ? Math.min(0.1, (now - this.lastDraw) / 1000) : 0, this.wind);
    this.lastDraw = now;
    this.post.render(this.scene, this.camera);
  }

  resize(width: number, height: number, pixelRatio: number, detail?: RideDetail): void {
    if (detail) {
      this.forest.setReach(detail);
      this.light.setShadowSize(detail.shadowSize);
      this.post.contactShading = detail.contactShading;
      this.post.reduceEffects = detail.reduceEffects;
      this.lightened = detail.reduceEffects;
    }
    // Setting the ratio then the size separately would allocate the canvas twice.
    if (this.renderer.getPixelRatio() !== pixelRatio || this.canvas.width !== Math.floor(width * pixelRatio) || this.canvas.height !== Math.floor(height * pixelRatio)) {
      this.renderer.setDrawingBufferSize(width, height, pixelRatio);
    }
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.post.setSize(this.canvas.width, this.canvas.height);
    this.spray.setViewport(height * pixelRatio, this.camera.fov);
    this.ropeLeast.value = (ROPE_PX * Math.tan((this.camera.fov * Math.PI) / 360)) / (height * pixelRatio);
    this.stars.setPixel(Math.max(1, (height * pixelRatio) / 1080));
  }

  lighten(): boolean {
    this.lightened = true;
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
    this.lamp.dispose();
    this.night.dispose();
    this.precipitation.dispose();
    this.post.dispose();
    this.renderer.dispose();
    // A page that opens and closes the ride would run out of contexts waiting for the browser to free this one.
    this.renderer.forceContextLoss();
  }
}

export const createRideStage = (setup: RideRendererSetup): RideRenderer => new RideStage(setup);
