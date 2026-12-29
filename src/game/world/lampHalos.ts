/**
 * The glow about each lamp by night, in the ride's own picture: a bright middle and a wide soft round, always facing the
 * eye and added to what is behind it, as light in cold air looks. Another engine draws its own (`lampGlow` in `nightPlan.ts`).
 */

import * as THREE from 'three';
import { NIGHT_LAMP, type NightLamp } from './nightPlan';

/** Half across a post's glow, metres; a station's lamp, under its roof, has less. */
const ROUND_M = { post: 4.6, station: 2.2 } as const;
/** From far off a glow is still this wide, as a share of how far off it is, so a lit run shows as a string of lamps. */
const LEAST = 0.0075;

const VERTEX = /* glsl */ `
  attribute vec3 lampAt, lampWay;
  attribute float roundM;
  uniform float uHazeM;
  varying vec2 vAt;
  varying float vStrength;
  void main() {
    vAt = position.xy;
    vec3 toEye = cameraPosition - lampAt;
    float away = length(toEye);
    toEye /= max(away, 0.01);
    // Less of it from behind the lamp, and none once the haze has it.
    float faced = 0.4 + 0.6 * smoothstep(-0.35, 0.45, dot(toEye, lampWay));
    vStrength = faced * exp(-pow(away / uHazeM, 1.25)) * smoothstep(0.6, 3.0, away);
    // Towards the eye by a little, so the mast and the snow behind do not cut it.
    vec4 seen = viewMatrix * vec4(lampAt + toEye * min(1.4, away * 0.3), 1.0);
    seen.xy += position.xy * max(roundM, away * ${LEAST});
    gl_Position = projectionMatrix * seen;
  }`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uColour;
  uniform float uOn;
  varying vec2 vAt;
  varying float vStrength;
  void main() {
    float r = length(vAt);
    if (r >= 1.0) discard;
    float edge = 1.0 - r;
    float soft = 0.55 * edge * edge * edge + 0.9 * exp(-r * r * 26.0) * edge;
    float middle = 9.0 * exp(-r * r * 420.0);
    gl_FragColor = vec4((uColour * soft + mix(uColour, vec3(1.0), 0.6) * middle) * vStrength * uOn, 1.0);
  }`;

export class LampHalos {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  /** `hazeM`: how far the haze reaches, the atmosphere's own. */
  constructor(hazeM: THREE.IUniform<number>) {
    const material = new THREE.ShaderMaterial({
      uniforms: { uColour: { value: new THREE.Color().setRGB(...NIGHT_LAMP.colour) }, uOn: { value: 0 }, uHazeM: hazeM },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), material);
    this.mesh.name = 'lamp-halos';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  set(lamps: readonly NightLamp[]): void {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const of = (values: number[], size: number) => new THREE.InstancedBufferAttribute(Float32Array.from(values), size);
    geometry.setAttribute('lampAt', of(lamps.flatMap(({ at }) => [at.x, at.y, at.z]), 3));
    geometry.setAttribute('lampWay', of(lamps.flatMap(({ toward }) => [toward.x, toward.y, toward.z]), 3));
    geometry.setAttribute('roundM', of(lamps.map(({ kind }) => ROUND_M[kind]), 1));
    geometry.instanceCount = lamps.length;
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
  }

  /** How far the lamps are up, 0 to 1. */
  setShare(share: number): void {
    this.mesh.material.uniforms.uOn.value = share;
    this.mesh.visible = share > 0 && this.mesh.geometry.instanceCount > 0;
  }
}
