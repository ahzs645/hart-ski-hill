/** Terrain heightfield decoded from a hill package's Int16 (decimetre) grid. */

import type { TerrainMeta } from '../hill/types';

export interface TerrainSample {
  elevation: number;
  /** ∂h/∂x (east), metres per metre */
  slopeX: number;
  /** ∂h/∂z (south), metres per metre */
  slopeZ: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export class Terrain {
  readonly width: number;
  readonly height: number;
  readonly pixelSize: number;
  readonly baseElevation: number;
  readonly heights: Float32Array;
  /** Extent in metres: coordinates run from 0 to localWidth / localHeight. */
  readonly localWidth: number;
  readonly localHeight: number;
  readonly minElevation: number;
  readonly maxElevation: number;
  readonly meta: TerrainMeta;

  constructor(meta: TerrainMeta, buffer: ArrayBuffer) {
    if (meta.encoding !== 'int16-decimetres') {
      throw new Error(`Unsupported terrain encoding: ${meta.encoding}`);
    }
    const expected = meta.width * meta.height * 2;
    if (buffer.byteLength !== expected) {
      throw new Error(`terrain.bin is ${buffer.byteLength} bytes, expected ${expected}`);
    }
    this.meta = meta;
    this.width = meta.width;
    this.height = meta.height;
    this.pixelSize = meta.pixelSize;
    this.baseElevation = meta.baseElevation;
    this.localWidth = (meta.width - 1) * meta.pixelSize;
    this.localHeight = (meta.height - 1) * meta.pixelSize;

    const view = new DataView(buffer);
    const heights = new Float32Array(meta.width * meta.height);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < heights.length; i++) {
      const h = meta.baseElevation + view.getInt16(i * 2, true) / 10;
      heights[i] = h;
      if (h < min) min = h;
      if (h > max) max = h;
    }
    this.heights = heights;
    this.minElevation = min;
    this.maxElevation = max;
  }

  /** Bilinear elevation at local metres (x east, z south), clamped to the grid. */
  elevationAt(x: number, z: number): number {
    const { width, height, pixelSize, heights } = this;
    const fx = clamp(x / pixelSize, 0, width - 1);
    const fz = clamp(z / pixelSize, 0, height - 1);
    const c0 = Math.min(width - 2, Math.floor(fx));
    const r0 = Math.min(height - 2, Math.floor(fz));
    const u = fx - c0;
    const v = fz - r0;
    const i = r0 * width + c0;
    const h00 = heights[i];
    const h10 = heights[i + 1];
    const h01 = heights[i + width];
    const h11 = heights[i + width + 1];
    return (h00 * (1 - u) + h10 * u) * (1 - v) + (h01 * (1 - u) + h11 * u) * v;
  }

  /** Elevation and slope at local metres. */
  sample(x: number, z: number): TerrainSample {
    const step = this.pixelSize * 0.75;
    const elevation = this.elevationAt(x, z);
    const x0 = clamp(x - step, 0, this.localWidth);
    const x1 = clamp(x + step, 0, this.localWidth);
    const z0 = clamp(z - step, 0, this.localHeight);
    const z1 = clamp(z + step, 0, this.localHeight);
    const dx = Math.max(1e-3, x1 - x0);
    const dz = Math.max(1e-3, z1 - z0);
    const slopeX = (this.elevationAt(x1, z) - this.elevationAt(x0, z)) / dx;
    const slopeZ = (this.elevationAt(x, z1) - this.elevationAt(x, z0)) / dz;
    return { elevation, slopeX, slopeZ };
  }

  slopeDegreesAt(x: number, z: number): number {
    const s = this.sample(x, z);
    return (Math.atan(Math.hypot(s.slopeX, s.slopeZ)) * 180) / Math.PI;
  }

  /** Unit surface normal in three.js axes (x east, y up, z south). */
  normalAt(x: number, z: number): [nx: number, ny: number, nz: number] {
    const s = this.sample(x, z);
    const len = Math.hypot(-s.slopeX, 1, -s.slopeZ);
    return [-s.slopeX / len, 1 / len, -s.slopeZ / len];
  }

  contains(x: number, z: number, margin = 0): boolean {
    return (
      x >= -margin &&
      x <= this.localWidth + margin &&
      z >= -margin &&
      z <= this.localHeight + margin
    );
  }

  clampToExtent(p: { x: number; z: number }, margin = 2): { x: number; z: number } {
    return {
      x: clamp(p.x, margin, this.localWidth - margin),
      z: clamp(p.z, margin, this.localHeight - margin),
    };
  }
}
