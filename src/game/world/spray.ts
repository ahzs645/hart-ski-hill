/** Snow thrown up by the rider: soft puffs that spread and fade. How they move is `sprayPuffs.ts`. */

import * as THREE from 'three';
import { SprayPuffs } from './sprayPuffs';

export class SnowSpray {
  readonly points: THREE.Points;
  private readonly puffs = new SprayPuffs();
  private readonly position = new THREE.BufferAttribute(this.puffs.position, 3);
  private readonly look = new THREE.BufferAttribute(this.puffs.look, 2);
  private readonly material: THREE.ShaderMaterial;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.position.setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('aLook', this.look.setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uPixels: { value: 800 }, uLight: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec2 aLook;
        uniform float uPixels;
        varying float vAlpha;
        void main() {
          vAlpha = aLook.y;
          vec4 p = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aLook.x * uPixels / max(0.4, -p.z);
          gl_Position = aLook.y > 0.0 ? projectionMatrix * p : vec4(2.0, 2.0, 2.0, 1.0);
          // A puff is round, not a card: compared at its near side, the snow under it does not cut it flat.
          vec4 near = projectionMatrix * vec4(p.xy, min(-0.4, p.z + aLook.x * 0.6), 1.0);
          if (aLook.y > 0.0) gl_Position.z = near.z / near.w * gl_Position.w;
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        uniform float uLight;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float soft = pow(max(0.0, 1.0 - r), 1.6);
          gl_FragColor = vec4(mix(vec3(0.62, 0.64, 0.86), vec3(1.5, 1.2, 1.0), 0.65 - 0.35 * gl_PointCoord.y) * uLight, soft * vAlpha);
        }`,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.name = 'spray';
  }

  /** How bright the puffs are, 1 by the ride's own daylight: they are lit, not glowing. */
  setLight(light: number): void {
    this.material.uniforms.uLight.value = light;
  }

  setViewport(heightPx: number, fovDeg: number): void {
    this.material.uniforms.uPixels.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number): void {
    this.puffs.emit(x, y, z, vx, vy, vz, sizeM);
    this.position.needsUpdate = true;
  }

  update(dt: number): void {
    this.puffs.step(dt);
    this.position.needsUpdate = true;
    this.look.needsUpdate = true;
  }

  clear(): void {
    this.puffs.clear();
    this.position.needsUpdate = true;
    this.look.needsUpdate = true;
  }
}
