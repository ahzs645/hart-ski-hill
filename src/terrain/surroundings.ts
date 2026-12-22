/** The land around a hill: coarse ground and canopy, single trees, houses and roads. */

import type { Terrain } from './terrain';
import type { TreeSpecies } from '../hill/forestZones';
import type { NeighbourhoodData, SurroundingsMeta, TreesMeta } from '../hill/types';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (t: number) => t * t * (3 - 2 * t);

/** How far outside the hill's own grid its edge blends into the coarse ground (metres). */
export const SEAM_M = 60;
const TREE_BYTES = 6;

export class Surroundings {
  readonly grid: number;
  readonly cellM: number;
  readonly x: number;
  readonly z: number;
  readonly spanM: number;
  private readonly heights: Float32Array;
  private readonly cover: Uint8Array;
  private readonly canopy: Uint8Array;

  constructor(meta: SurroundingsMeta, buffer: ArrayBuffer, baseElevation: number) {
    const cells = meta.grid * meta.grid;
    if (buffer.byteLength !== cells * 4) {
      throw new Error(`${meta.file} is ${buffer.byteLength} bytes, expected ${cells * 4}`);
    }
    this.grid = meta.grid;
    this.cellM = meta.cellM;
    this.x = meta.x;
    this.z = meta.z;
    this.spanM = (meta.grid - 1) * meta.cellM;
    const view = new DataView(buffer);
    this.heights = new Float32Array(cells);
    for (let i = 0; i < cells; i++) this.heights[i] = baseElevation + view.getInt16(i * 2, true) / 10;
    this.cover = new Uint8Array(buffer, cells * 2, cells);
    this.canopy = new Uint8Array(buffer, cells * 3, cells);
  }

  private bilinear(values: ArrayLike<number>, x: number, z: number): number {
    const last = this.grid - 1;
    const fx = clamp((x - this.x) / this.cellM, 0, last);
    const fz = clamp((z - this.z) / this.cellM, 0, last);
    const c = Math.min(last - 1, Math.floor(fx));
    const r = Math.min(last - 1, Math.floor(fz));
    const u = fx - c;
    const v = fz - r;
    const i = r * this.grid + c;
    return (
      (values[i] * (1 - u) + values[i + 1] * u) * (1 - v) +
      (values[i + this.grid] * (1 - u) + values[i + this.grid + 1] * u) * v
    );
  }

  elevationAt(x: number, z: number): number {
    return this.bilinear(this.heights, x, z);
  }

  /** Share of the ground under trees, 0 to 1. */
  coverAt(x: number, z: number): number {
    return this.bilinear(this.cover, x, z) / 100;
  }

  /** Mean height of the trees, metres. */
  canopyAt(x: number, z: number): number {
    return this.bilinear(this.canopy, x, z) / 4;
  }
}

/** A tree as the survey found it: its place, its height and its crown's radius. */
export interface FoundTree {
  x: number;
  z: number;
  heightM: number;
  crownM: number;
}

/** One of a hill's trees, with the species it is drawn as (`hill/forestZones.ts`), the same in every picture. */
export interface HillTree extends FoundTree {
  species: TreeSpecies;
  /** Regeneration, its crown to the ground. */
  young: boolean;
}

export function decodeTrees(meta: TreesMeta, buffer: ArrayBuffer): FoundTree[] {
  if (buffer.byteLength !== meta.count * TREE_BYTES) {
    throw new Error(`${meta.file} is ${buffer.byteLength} bytes, expected ${meta.count * TREE_BYTES}`);
  }
  const view = new DataView(buffer);
  const trees: FoundTree[] = [];
  // Steps in a metre: 20 unless the package says otherwise (`unitM`).
  const steps = meta.unitM ? 1 / meta.unitM : 20;
  for (let i = 0; i < meta.count; i++) {
    const o = i * TREE_BYTES;
    trees.push({
      x: meta.x + view.getUint16(o, true) / steps,
      z: meta.z + view.getUint16(o + 2, true) / steps,
      heightM: view.getUint8(o + 4) / 5,
      crownM: view.getUint8(o + 5) / 10,
    });
  }
  return trees;
}

/** One ground surface: the hill's fine grid, blended into the coarse land around it. */
export class Land {
  constructor(
    readonly terrain: Terrain,
    readonly around: Surroundings | null,
  ) {}

  /** Metres outside the hill's own grid; 0 inside it. */
  outside(x: number, z: number): number {
    const dx = Math.max(0, -x, x - this.terrain.localWidth);
    const dz = Math.max(0, -z, z - this.terrain.localHeight);
    return Math.hypot(dx, dz);
  }

  elevationAt(x: number, z: number): number {
    const d = this.outside(x, z);
    if (d === 0 || !this.around) return this.terrain.elevationAt(x, z);
    const far = this.around.elevationAt(x, z);
    if (d >= SEAM_M) return far;
    const t = smooth(d / SEAM_M);
    return this.terrain.elevationAt(x, z) * (1 - t) + far * t;
  }
}

export type { NeighbourhoodData };
