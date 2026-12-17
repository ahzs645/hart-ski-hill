/** The night sky's stars as points on the dome: round, steady in size however the lens is set, and behind everything. */

import * as THREE from 'three';
import type { RideConditions } from '../rideRenderer';
import { starlight, starsUp } from './nightSky';

export class Stars {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private shown = '';

  constructor(radius: number) {
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uShow: { value: 0 }, uPixel: { value: 1 }, uRadius: { value: radius }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec2 aStar;
        uniform float uShow, uPixel, uRadius, uTime;
        varying vec3 vLight;
        void main() {
          vec3 colour = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.94, 0.86), smoothstep(0.1, 0.5, aStar.y));
          colour = mix(colour, vec3(1.0, 0.68, 0.42), smoothstep(0.5, 1.0, aStar.y));
          // Low ones are dimmed by the air they are seen through, and tremble more in it.
          float up = position.y;
          float tremble = 1.0 + 0.22 * (1.0 - smoothstep(0.1, 0.8, up)) * sin(uTime * (5.0 + 4.0 * fract(aStar.x * 917.0)) + aStar.x * 4000.0);
          vLight = colour * (0.4 + 5.0 * aStar.x) * smoothstep(0.0, 0.22, up) * tremble * uShow;
          gl_PointSize = (2.2 + 2.4 * aStar.x) * uPixel;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position * uRadius, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vLight;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(vLight * smoothstep(1.0, 0.1, r), 1.0);
        }`,
    });
    this.points = new THREE.Points(new THREE.BufferGeometry(), material);
    this.points.name = 'stars';
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  set(conditions: RideConditions): void {
    const show = starlight(conditions);
    this.points.visible = show > 0 && conditions.stars !== undefined;
    this.points.material.uniforms.uShow.value = show;
    const key = JSON.stringify(conditions.stars ?? null);
    if (!this.points.visible || key === this.shown) return;
    this.shown = key;
    const numbers = starsUp(conditions);
    const all = new THREE.InterleavedBuffer(numbers, 5);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(all, 3, 0));
    geometry.setAttribute('aStar', new THREE.InterleavedBufferAttribute(all, 2, 3));
    this.points.geometry.dispose();
    this.points.geometry = geometry;
  }

  setPixel(size: number): void {
    this.points.material.uniforms.uPixel.value = size;
  }

  follow(eye: THREE.Vector3, seconds: number): void {
    this.points.position.copy(eye);
    this.points.material.uniforms.uTime.value = seconds % 1000;
  }
}
