/**
 * The marks riders press into the snow: a small height map that travels with the
 * rider. It wraps, so moving only clears the strip that comes into view.
 */

import * as THREE from 'three';

export const TRACK_LEVEL = 128;

export class SnowTracks {
  readonly texture: THREE.DataTexture;
  readonly centre = new THREE.Vector2();
  readonly spanM: number;
  private readonly size: number;
  private readonly cellM: number;
  private readonly data: Uint8Array<ArrayBuffer>;
  private originC = NaN;
  private originR = NaN;

  constructor(size: number, cellM: number) {
    this.size = size;
    this.cellM = cellM;
    this.spanM = size * cellM;
    this.data = new Uint8Array(size * size).fill(TRACK_LEVEL);
    this.texture = new THREE.DataTexture(this.data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
    this.texture.wrapS = this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
  }

  private index(c: number, r: number): number {
    const n = this.size;
    return (((r % n) + n) % n) * n + (((c % n) + n) % n);
  }

  clear(): void {
    this.data.fill(TRACK_LEVEL);
    this.originC = this.originR = NaN;
    this.texture.needsUpdate = true;
  }

  moveTo(x: number, z: number): void {
    const n = this.size;
    const c = Math.round(x / this.cellM) - n / 2;
    const r = Math.round(z / this.cellM) - n / 2;
    const dc = c - this.originC;
    const dr = r - this.originR;
    this.centre.set(x, z);
    if (Math.abs(dc) < 16 && Math.abs(dr) < 16) return;
    if (!(Math.abs(dc) < n && Math.abs(dr) < n)) {
      this.data.fill(TRACK_LEVEL);
    } else {
      const c0 = dc > 0 ? this.originC + n : c;
      for (let k = 0; k < Math.abs(dc); k++) for (let j = 0; j < n; j++) this.data[this.index(c0 + k, r + j)] = TRACK_LEVEL;
      const r0 = dr > 0 ? this.originR + n : r;
      for (let k = 0; k < Math.abs(dr); k++) for (let j = 0; j < n; j++) this.data[this.index(c + j, r0 + k)] = TRACK_LEVEL;
    }
    this.originC = c;
    this.originR = r;
    this.texture.needsUpdate = true;
  }

  /** Presses one edge or base into the snow from a to b, with a small lip at each side. */
  press(ax: number, az: number, bx: number, bz: number, halfWidthM: number, depth: number): void {
    if (Number.isNaN(this.originC)) return;
    const reach = halfWidthM + this.cellM * 2.5;
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    if (len2 > 9) return;
    const c0 = Math.max(this.originC, Math.floor((Math.min(ax, bx) - reach) / this.cellM));
    const c1 = Math.min(this.originC + this.size - 1, Math.ceil((Math.max(ax, bx) + reach) / this.cellM));
    const r0 = Math.max(this.originR, Math.floor((Math.min(az, bz) - reach) / this.cellM));
    const r1 = Math.min(this.originR + this.size - 1, Math.ceil((Math.max(az, bz) + reach) / this.cellM));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const px = c * this.cellM - ax;
        const pz = r * this.cellM - az;
        const t = len2 > 1e-9 ? Math.min(1, Math.max(0, (px * dx + pz * dz) / len2)) : 0;
        const d = Math.hypot(px - dx * t, pz - dz * t);
        if (d > reach) continue;
        const i = this.index(c, r);
        // Soft-sided, so the sides do not follow the cells.
        const inside = Math.min(1, Math.max(0, (halfWidthM - d) / this.cellM + 0.5));
        if (inside > 0) this.data[i] = Math.min(this.data[i], TRACK_LEVEL - depth * inside);
        else if (this.data[i] >= TRACK_LEVEL) this.data[i] = Math.max(this.data[i], TRACK_LEVEL + depth * 0.35);
      }
    }
    this.texture.needsUpdate = true;
  }
}
