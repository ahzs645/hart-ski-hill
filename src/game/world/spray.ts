/**
 * Snow in the air round the rider: soft puffs that spread and fade, grains, and crystals that flash. How they move is
 * `sprayPuffs.ts`. Seen against the sun all of it glows, as thin snow passes the light on rather than throwing it back.
 */

import * as THREE from 'three';
import { RIDE_LAMP } from '../rideRenderer';
import { LAMP_GLSL, type Headlamp } from './headlamp';
import { SprayPuffs, type Sight, type SnowKind } from './sprayPuffs';

export class SnowSpray {
  readonly points: THREE.Points;
  private readonly puffs = new SprayPuffs();
  private readonly position = new THREE.BufferAttribute(this.puffs.position, 3);
  private readonly look = new THREE.BufferAttribute(this.puffs.look, 2);
  private readonly material: THREE.ShaderMaterial;

  constructor(lamp: Headlamp['uniforms']) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.position.setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('aLook', this.look.setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uPixels: { value: 800 }, uLight: { value: 1 }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, ...lamp },
      vertexShader: /* glsl */ `
        attribute vec2 aLook;
        uniform float uPixels;
        uniform vec3 uSunDir;
        varying float vAlpha;
        varying float vGrain;
        varying float vLump;
        varying float vGlow;
        varying float vLamp;
        ${LAMP_GLSL}
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          vGrain = aLook.x < 0.08 ? 1.0 : 0.0;
          // A broken piece is not round: each has corners of its own, by its size.
          vLump = vGrain * step(0.022, aLook.x) * (1.0 + fract(aLook.x * 4321.7) * 6.28);
          vGlow = pow(max(0.0, dot(normalize(position - cameraPosition), uSunDir)), 6.0);
          vLamp = lampAt(position);
          // The cloud thins before it reaches the eye: it is to be looked at, not to blind.
          vAlpha = aLook.y * mix(smoothstep(0.9, 3.2, -p.z), smoothstep(1.0, 2.6, -p.z), vGrain);
          // A grain smaller than the pixels it falls between would flicker: it is drawn as large as they are, and fainter.
          float across = aLook.x * uPixels / max(0.4, -p.z);
          float least = 1.8 * vGrain;
          vAlpha *= across < least ? max(0.2, across * across / (least * least)) : 1.0;
          gl_PointSize = max(across, least);
          gl_Position = aLook.y > 0.0 ? projectionMatrix * p : vec4(2.0, 2.0, 2.0, 1.0);
          // A puff is round, not a card: compared at its near side, the snow under it does not cut it flat.
          vec4 near = projectionMatrix * vec4(p.xy, min(-0.4, p.z + aLook.x * 0.6), 1.0);
          if (aLook.y > 0.0) gl_Position.z = near.z / near.w * gl_Position.w;
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying float vGrain;
        varying float vLump;
        varying float vGlow;
        varying float vLamp;
        uniform float uLight;
        void main() {
          vec2 off = gl_PointCoord - 0.5;
          float r = length(off) * 2.0;
          if (vLump > 0.5) {
            float round = atan(off.y, off.x);
            r *= 1.16 + 0.16 * sin(round * 3.0 + vLump) + 0.1 * sin(round * 5.0 - vLump * 2.0);
          }
          float soft = mix(pow(max(0.0, 1.0 - r), 1.6), smoothstep(1.0, 0.55, r), vGrain);
          vec3 shade = vec3(0.62, 0.64, 0.86);
          vec3 lit = vec3(1.5, 1.2, 1.0) * (1.0 + mix(1.1, 2.6, vGrain) * vGlow);
          gl_FragColor = vec4(mix(shade, lit, mix(0.65 - 0.35 * gl_PointCoord.y, 0.8, vGrain)) * uLight
            + vec3(${RIDE_LAMP.colour.join(', ')}) * vLamp * mix(0.9, 2.2, vGrain), soft * vAlpha);
        }`,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.name = 'spray';
  }

  /** How bright the puffs are, 1 by the ride's own daylight: they are lit, not glowing. */
  setLight(light: number, sunDir: THREE.Vector3): void {
    this.material.uniforms.uLight.value = light;
    this.material.uniforms.uSunDir.value.copy(sunDir);
  }

  setViewport(heightPx: number, fovDeg: number): void {
    this.material.uniforms.uPixels.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number, kind?: SnowKind): void {
    this.puffs.emit(x, y, z, vx, vy, vz, sizeM, kind);
    this.position.needsUpdate = true;
  }

  update(dt: number, sight?: Sight, wind?: { x: number; z: number }): void {
    this.puffs.step(dt, sight, wind);
    this.position.needsUpdate = true;
    this.look.needsUpdate = true;
  }

  clear(): void {
    this.puffs.clear();
    this.position.needsUpdate = true;
    this.look.needsUpdate = true;
  }
}
