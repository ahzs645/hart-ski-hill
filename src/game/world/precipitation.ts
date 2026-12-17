/**
 * Falling snow or rain round the camera, for the ride's own picture: a box of flakes or streaks that moves with the
 * eye, so it is always full however fast the rider goes. Nothing falls in clear or overcast weather.
 */

import * as THREE from 'three';
import { RIDE_LAMP } from '../rideRenderer';
import { LAMP_GLSL, type Headlamp } from './headlamp';

const BOX_M = 48;
const HIGH_M = 26;
const FLAKES = 6000;
const DROPS = 4500;

const wrap = (v: number, centre: number, span: number) => centre + ((((v - centre + span / 2) % span) + span) % span) - span / 2;

export class Precipitation {
  readonly group = new THREE.Group();
  private readonly snow: THREE.Points;
  private readonly rain: THREE.LineSegments;
  private readonly flakes = new Float32Array(FLAKES * 3);
  private readonly drops = new Float32Array(DROPS * 3);
  private readonly snowPositions: THREE.BufferAttribute;
  private readonly rainPositions: THREE.BufferAttribute;
  private readonly tint = { value: new THREE.Color(1, 1, 1) };
  private kind: 'none' | 'snow' | 'rain' = 'none';
  private time = 0;

  constructor(lamp: Headlamp['uniforms']) {
    this.group.name = 'precipitation';
    for (const [buffer, count] of [[this.flakes, FLAKES], [this.drops, DROPS]] as const) {
      for (let i = 0; i < count; i++) {
        buffer[i * 3] = (Math.random() - 0.5) * BOX_M;
        buffer[i * 3 + 1] = (Math.random() - 0.5) * HIGH_M;
        buffer[i * 3 + 2] = (Math.random() - 0.5) * BOX_M;
      }
    }
    const snowGeometry = new THREE.BufferGeometry();
    this.snowPositions = new THREE.BufferAttribute(new Float32Array(FLAKES * 3), 3).setUsage(THREE.DynamicDrawUsage);
    snowGeometry.setAttribute('position', this.snowPositions);
    this.snow = new THREE.Points(
      snowGeometry,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uTint: this.tint, ...lamp },
        vertexShader: /* glsl */ `
          varying float vLamp;
          ${LAMP_GLSL}
          void main() {
            vLamp = lampAt(position);
            vec4 p = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = clamp(90.0 / max(0.5, -p.z), 1.0, 14.0);
            gl_Position = projectionMatrix * p;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uTint;
          varying float vLamp;
          void main() {
            float r = length(gl_PointCoord - 0.5) * 2.0;
            gl_FragColor = vec4(uTint + vec3(${RIDE_LAMP.colour.join(', ')}) * vLamp * 1.6, pow(max(0.0, 1.0 - r), 1.5) * 0.9);
          }`,
      }),
    );
    const rainGeometry = new THREE.BufferGeometry();
    this.rainPositions = new THREE.BufferAttribute(new Float32Array(DROPS * 6), 3).setUsage(THREE.DynamicDrawUsage);
    rainGeometry.setAttribute('position', this.rainPositions);
    this.rain = new THREE.LineSegments(
      rainGeometry,
      new THREE.LineBasicMaterial({ color: 0xb8c4d4, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    for (const part of [this.snow, this.rain]) {
      part.frustumCulled = false;
      part.visible = false;
      this.group.add(part);
    }
  }

  /** What falls, and the light it is seen in (the sky's, so flakes go grey at dusk and dark at night). */
  set(weather: 'clear' | 'overcast' | 'rain' | 'snow', light: THREE.Color): void {
    this.kind = weather === 'snow' ? 'snow' : weather === 'rain' ? 'rain' : 'none';
    this.snow.visible = this.kind === 'snow';
    this.rain.visible = this.kind === 'rain';
    this.tint.value.copy(light);
    (this.rain.material as THREE.LineBasicMaterial).color.copy(light).multiplyScalar(0.85);
  }

  /** Moves everything on by `dt` seconds, round the eye at `eye`. */
  update(eye: THREE.Vector3, dt: number, wind: { x: number; z: number }): void {
    if (this.kind === 'none') return;
    this.time += dt;
    if (this.kind === 'snow') {
      const out = this.snowPositions.array as Float32Array;
      for (let i = 0; i < FLAKES; i++) {
        const o = i * 3;
        const sway = Math.sin(this.time * 0.9 + i) * 0.35;
        this.flakes[o] += (sway + wind.x * 0.8) * dt;
        this.flakes[o + 1] -= (0.9 + (i % 7) * 0.08) * dt;
        this.flakes[o + 2] += Math.cos(this.time * 0.7 + i * 1.3) * 0.25 * dt + wind.z * 0.8 * dt;
        out[o] = wrap(this.flakes[o], eye.x, BOX_M);
        out[o + 1] = wrap(this.flakes[o + 1], eye.y, HIGH_M);
        out[o + 2] = wrap(this.flakes[o + 2], eye.z, BOX_M);
      }
      this.snowPositions.needsUpdate = true;
    } else {
      const out = this.rainPositions.array as Float32Array;
      for (let i = 0; i < DROPS; i++) {
        const o = i * 3;
        this.drops[o + 1] -= 9 * dt;
        this.drops[o] += wind.x * dt;
        this.drops[o + 2] += wind.z * dt;
        const x = wrap(this.drops[o], eye.x, BOX_M);
        const y = wrap(this.drops[o + 1], eye.y, HIGH_M);
        const z = wrap(this.drops[o + 2], eye.z, BOX_M);
        out.set([x, y, z, x - wind.x * 0.06, y + 0.55, z - wind.z * 0.06], i * 6);
      }
      this.rainPositions.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const part of [this.snow, this.rain]) {
      part.geometry.dispose();
      (part.material as THREE.Material).dispose();
    }
  }
}
