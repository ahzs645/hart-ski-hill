/**
 * The hill's lamps in the ride's own picture. Those near the rider light everything about them, one real light each;
 * the light of them all lies on the snow as a picture (`uPools`), which takes over from the real ones with distance, so
 * a lit run is seen to be lit from across the valley. None casts a shadow. On from dusk (`lampShare`).
 */

import * as THREE from 'three';
import type { Hill } from '../../hill/loadHill';
import type { RideConditions, RideWorld } from '../rideRenderer';
import { painted } from './lifts/shapes';
import { LampHalos } from './lampHalos';
import { lampPosts, nightGlow } from './nightParts';
import { LAMP_NEAR_M, lampShare, NIGHT_LAMP, nearestLamps, type NightLamp } from './nightPlan';

const STRENGTH = 60;
/** How bright lit things are drawn: past white, as the eye sees a lamp by night. */
const GLOW = 1.7;
const EDGE_M = 40;

/** Adds the lamps' light to snow. Needs `vSnowPos`; goes after the lights have been added up. */
export const POOL_GLSL = {
  uniforms: /* glsl */ `
    uniform sampler2D uPools;
    uniform vec4 uPoolBox;
    uniform vec3 uPoolNear;
    uniform float uPoolsOn;`,
  add: /* glsl */ `
    if (uPoolsOn > 0.0) {
      vec2 poolUv = (vSnowPos.xz - uPoolBox.xy) / uPoolBox.zw;
      vec2 poolIn = step(vec2(0.0), poolUv) * step(poolUv, vec2(1.0));
      float pool = texture2D(uPools, poolUv).r * poolIn.x * poolIn.y;
      pool *= smoothstep(uPoolNear.z * 0.65, uPoolNear.z, distance(vSnowPos.xz, uPoolNear.xy));
      reflectedLight.directDiffuse += diffuseColor.rgb * vec3(${NIGHT_LAMP.colour.join(', ')}) * pool * uPoolsOn * 1.0;
    }`,
};

export class NightLights {
  readonly group = new THREE.Group();
  readonly uniforms = {
    uPools: { value: new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat) as THREE.Texture },
    /** The pools' square on the hill: its corner and its sides, metres. */
    uPoolBox: { value: new THREE.Vector4(0, 0, 1, 1) },
    /** Where the rider is, and how far from them the real lights reach. */
    uPoolNear: { value: new THREE.Vector3(0, 0, LAMP_NEAR_M) },
    uPoolsOn: { value: 0 },
  };
  /** Whether what is lit by night is shown now, for the lifts' cabins too. */
  lit = false;
  private share = 0;
  private lamps: readonly NightLamp[] = [];
  private readonly spots: THREE.SpotLight[];
  private readonly glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  private readonly steel = painted();
  private parts: THREE.Mesh[] = [];
  private readonly halos: LampHalos;

  /** `most`: how many lamps light things by themselves at once. Each costs every lit pixel a little. */
  constructor(
    private readonly hill: Hill,
    private readonly world: RideWorld,
    private readonly most: number,
    private readonly poolsSize: number,
    hazeM: THREE.IUniform<number>,
  ) {
    this.group.name = 'night-lights';
    this.glow.color.setScalar(GLOW);
    const colour = new THREE.Color().setRGB(...NIGHT_LAMP.colour);
    this.spots = Array.from({ length: most }, () => {
      const spot = new THREE.SpotLight(colour, 0, NIGHT_LAMP.reachM, THREE.MathUtils.degToRad(NIGHT_LAMP.halfAngleDegrees), 0.9, 0.9);
      spot.visible = false;
      this.group.add(spot, spot.target);
      return spot;
    });
    this.halos = new LampHalos(hazeM);
    this.group.add(this.halos.mesh);
    this.build();
  }

  /** What glows, for the parts that move with a lift. */
  get material(): THREE.MeshBasicMaterial {
    return this.glow;
  }

  /** Stands the posts and lays the pools for the world's lamps as they are now. */
  build(): void {
    for (const part of this.parts) {
      part.removeFromParent();
      part.geometry.dispose();
    }
    this.lamps = this.world.lamps;
    const mesh = (name: string, geometry: THREE.BufferGeometry | null, material: THREE.Material) => {
      if (!geometry) return [];
      const part = new THREE.Mesh(geometry, material);
      part.name = name;
      this.group.add(part);
      return [part];
    };
    const posts = mesh('lamp-posts', lampPosts(this.lamps), this.steel);
    for (const part of posts) part.castShadow = part.receiveShadow = true;
    const glow = mesh('night-glow', nightGlow(this.hill, this.world), this.glow);
    for (const part of glow) part.visible = this.lit;
    this.parts = [...posts, ...glow];
    this.halos.set(this.lamps);
    this.halos.setShare(this.share);
    this.layPools();
  }

  private layPools(): void {
    this.uniforms.uPools.value.dispose();
    const box = new THREE.Box2();
    for (const { pool } of this.lamps) box.expandByPoint(new THREE.Vector2(pool.x, pool.z));
    if (box.isEmpty()) box.set(new THREE.Vector2(), new THREE.Vector2(1, 1));
    box.expandByScalar(EDGE_M);
    const size = box.getSize(new THREE.Vector2());
    const n = this.poolsSize;
    const data = poolLight(this.lamps, { x: box.min.x, z: box.min.y, wide: size.x, long: size.y }, n);
    const texture = new THREE.DataTexture(data, n, n, THREE.RedFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    this.uniforms.uPools.value = texture;
    this.uniforms.uPoolBox.value.set(box.min.x, box.min.y, size.x, size.y);
  }

  setConditions(conditions: RideConditions): void {
    this.share = lampShare(conditions);
    this.lit = this.share > 0;
    this.uniforms.uPoolsOn.value = this.share;
    this.halos.setShare(this.share);
    // All or none are lights of the scene: a change of their number makes every shader again.
    for (const spot of this.spots) spot.visible = this.lit;
    for (const part of this.parts) if (part.name === 'night-glow') part.visible = this.lit;
  }

  /** Puts the real lights at the lamps nearest the rider. */
  update(rider: { x: number; z: number }): void {
    if (!this.lit) return;
    const { lamps, reachM } = nearestLamps(this.lamps, rider, this.most);
    this.uniforms.uPoolNear.value.set(rider.x, rider.z, reachM);
    this.spots.forEach((spot, i) => {
      const near = lamps[i];
      spot.intensity = near ? STRENGTH * near.share * this.share * (near.lamp.kind === 'station' ? 0.45 : 1) : 0;
      if (!near) return;
      const { at, toward } = near.lamp;
      spot.position.set(at.x, at.y, at.z);
      spot.target.position.set(at.x + toward.x * 10, at.y + toward.y * 10, at.z + toward.z * 10);
    });
  }

  dispose(): void {
    this.uniforms.uPools.value.dispose();
    for (const spot of this.spots) spot.dispose();
  }
}

/** The light of every lamp on the snow, 0 to 255, over a box of the hill: a soft round each, never brighter than one where they meet. */
export function poolLight(lamps: readonly NightLamp[], box: { x: number; z: number; wide: number; long: number }, n: number): Uint8Array<ArrayBuffer> {
  const dark = new Float32Array(n * n).fill(1);
  const [cw, cl] = [box.wide / n, box.long / n];
  for (const { pool, poolM, kind } of lamps) {
    const strength = kind === 'station' ? 0.6 : 1;
    const c0 = Math.max(0, Math.floor((pool.x - poolM - box.x) / cw));
    const c1 = Math.min(n - 1, Math.ceil((pool.x + poolM - box.x) / cw));
    const r0 = Math.max(0, Math.floor((pool.z - poolM - box.z) / cl));
    const r1 = Math.min(n - 1, Math.ceil((pool.z + poolM - box.z) / cl));
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const away = Math.hypot(box.x + (c + 0.5) * cw - pool.x, box.z + (r + 0.5) * cl - pool.z) / poolM;
        if (away < 1) dark[r * n + c] *= 1 - strength * (1 - away * away) ** 2;
      }
  }
  return Uint8Array.from(dark, (d) => Math.round((1 - d) * 255));
}
