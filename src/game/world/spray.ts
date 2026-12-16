/** Snow thrown up by the rider: soft puffs that spread and fade. */

import * as THREE from 'three';

const COUNT = 420;

interface Puff {
  velocity: THREE.Vector3;
  age: number;
  life: number;
  size: number;
}

export class SnowSpray {
  readonly points: THREE.Points;
  private readonly position = new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3);
  private readonly look = new THREE.BufferAttribute(new Float32Array(COUNT * 2), 2);
  private readonly puffs: Puff[] = [];
  private readonly material: THREE.ShaderMaterial;
  private next = 0;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.position.setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('aLook', this.look.setUsage(THREE.DynamicDrawUsage));
    for (let i = 0; i < COUNT; i++) this.puffs.push({ velocity: new THREE.Vector3(), age: 1, life: 0, size: 0 });
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uPixels: { value: 800 } },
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
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float soft = pow(max(0.0, 1.0 - r), 1.6);
          gl_FragColor = vec4(mix(vec3(0.62, 0.64, 0.86), vec3(1.5, 1.2, 1.0), 0.65 - 0.35 * gl_PointCoord.y), soft * vAlpha);
        }`,
    });
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.name = 'spray';
  }

  setViewport(heightPx: number, fovDeg: number): void {
    this.material.uniforms.uPixels.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number): void {
    const puff = this.puffs[this.next];
    const i = this.next;
    this.next = (this.next + 1) % COUNT;
    puff.velocity.set(vx, vy, vz);
    puff.age = 0;
    puff.life = 0.45 + Math.random() * 0.6;
    puff.size = sizeM * (0.6 + Math.random() * 0.8);
    this.position.setXYZ(i, x, y, z);
  }

  update(dt: number): void {
    for (let i = 0; i < COUNT; i++) {
      const puff = this.puffs[i];
      puff.age += dt;
      if (puff.age >= puff.life) {
        this.look.setXY(i, 0, 0);
        continue;
      }
      const drag = Math.exp(-2.4 * dt);
      puff.velocity.multiplyScalar(drag);
      puff.velocity.y -= 4.2 * dt;
      this.position.setXYZ(
        i,
        this.position.getX(i) + puff.velocity.x * dt,
        this.position.getY(i) + puff.velocity.y * dt,
        this.position.getZ(i) + puff.velocity.z * dt,
      );
      const t = puff.age / puff.life;
      this.look.setXY(i, puff.size * (0.5 + 1.9 * t), 0.5 * (1 - t) * Math.min(1, t * 10));
    }
    this.position.needsUpdate = true;
    this.look.needsUpdate = true;
  }

  clear(): void {
    for (const puff of this.puffs) puff.age = puff.life = 0;
    this.update(0);
  }
}
