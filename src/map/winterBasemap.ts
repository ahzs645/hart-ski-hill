/**
 * The winter map under the trail map and the ride's minimap, drawn from the hill's own
 * data: LiDAR ground, every tree found in the LiDAR, OpenStreetMap roads and houses.
 *
 * It covers the land around the hill as well as the hill, so no view runs off its edge.
 */

import type { Hill } from '../hill/loadHill';
import type { Vec2 } from '../hill/types';
import type { HillTree } from '../terrain/surroundings';

export interface BasemapTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface BasemapOptions {
  built: boolean;
  trees: boolean;
  /** Trees standing up suit a map that stays north-up; a map that turns needs crowns from above. */
  standing: boolean;
}

/** How far past the hill's own grid the fine ground goes (metres). */
const NEAR_MARGIN_M = 500;
const NEAR_CELL_M = 2;
/** Outside the hill the ground is 16 m cells: shade over that distance or every cell shows. */
const COARSE_STEP = 8;
const CONTOUR_M = 5;
const INDEX_CONTOUR_M = 25;
/** Heights are stretched for the shading only; a 50 m hill is nearly flat to the light. */
const RELIEF = 2.1;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// From the north-west, the usual hillshade convention.
const LIGHT = (() => {
  const v = [-0.56, 0.66, -0.5];
  const l = Math.hypot(v[0], v[1], v[2]);
  return v.map((n) => n / l) as [number, number, number];
})();

/** Snow colour for a slope (rise per metre east and south) and a share of tree cover. */
export function snowColour(sx: number, sz: number, cover: number): [number, number, number] {
  const nx = -sx * RELIEF;
  const nz = -sz * RELIEF;
  const lit = (nx * LIGHT[0] + LIGHT[1] + nz * LIGHT[2]) / Math.hypot(nx, 1, nz);
  // Level ground sits a little below white, so a face turned to the light can still be brighter.
  const t = clamp((lit - LIGHT[1]) * 1.5, -1, 1);
  const level = [240, 245, 251];
  const end = t < 0 ? [150, 174, 211] : [255, 255, 255];
  const k = Math.abs(t);
  const under = [186, 205, 203];
  const c = clamp(cover, 0, 1) * 0.6;
  const mix = (i: number) => (level[i] + (end[i] - level[i]) * k) * (1 - c) + under[i] * c * (1 - Math.max(0, -t) * 0.35);
  return [mix(0), mix(1), mix(2)];
}

/** Line pieces [x1, z1, x2, z2, …] where a grid of heights crosses `level`, in grid cells. */
export function contourAt(heights: ArrayLike<number>, cols: number, rows: number, level: number): number[] {
  const out: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c;
      const a = heights[i] - level;
      const b = heights[i + 1] - level;
      const d = heights[i + cols] - level;
      const e = heights[i + cols + 1] - level;
      const pts: number[] = [];
      if (a > 0 !== b > 0) pts.push(c + a / (a - b), r);
      if (b > 0 !== e > 0) pts.push(c + 1, r + b / (b - e));
      if (d > 0 !== e > 0) pts.push(c + d / (d - e), r + 1);
      if (a > 0 !== d > 0) pts.push(c, r + a / (a - d));
      for (let k = 0; k + 3 < pts.length; k += 4) out.push(pts[k], pts[k + 1], pts[k + 2], pts[k + 3]);
    }
  }
  return out;
}

interface Ground {
  canvas: HTMLCanvasElement;
  x: number;
  z: number;
  width: number;
  height: number;
}

/** A conifer seen from the south and a little above: three skirts with snow on the lit side. */
function standingTree(dark: string, light: string, snow: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 48;
  canvas.height = 72;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#5b4a3f';
  ctx.fillRect(21.5, 60, 5, 11);
  for (const [top, bottom, half] of [[30, 64, 21], [15, 46, 16], [2, 29, 11]]) {
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(24, top);
    ctx.lineTo(24 + half, bottom);
    ctx.quadraticCurveTo(24, bottom + 5, 24 - half, bottom);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.moveTo(24, top);
    ctx.lineTo(24 - half, bottom);
    ctx.quadraticCurveTo(24 - half * 0.4, bottom + 3.4, 23, bottom + 2.4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = snow;
    ctx.beginPath();
    ctx.moveTo(24, top);
    ctx.lineTo(24 - half * 0.72, top + (bottom - top) * 0.72);
    ctx.lineTo(24 - half * 0.3, top + (bottom - top) * 0.6);
    ctx.lineTo(24 - half * 0.08, top + (bottom - top) * 0.78);
    ctx.lineTo(24 + half * 0.3, top + (bottom - top) * 0.42);
    ctx.closePath();
    ctx.fill();
  }
  return canvas;
}

/** A crown from straight above, with the shadow it throws away from the light. */
function crown(dark: string, light: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(72, 92, 138, 0.3)';
  ctx.beginPath();
  ctx.arc(19, 19, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.arc(14, 14, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.arc(11.5, 11.5, 6, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}

class WinterBasemap {
  private readonly grounds: Ground[] = [];
  private readonly contours: { path: Path2D; index: boolean }[] = [];
  private readonly roads: { path: Path2D; width: number }[] = [];
  private readonly houses = new Path2D();
  /** North to south, so a nearer tree stands in front of the one behind it. */
  private readonly trees: HillTree[];
  private readonly standing: HTMLCanvasElement[];
  private readonly crowns: HTMLCanvasElement[];

  constructor(private readonly hill: Hill) {
    const { terrain, land } = hill;
    if (land.around) {
      const { x, z, spanM } = land.around;
      this.grounds.push(this.shade(x, z, spanM, spanM, 16, false));
    }
    this.grounds.push(
      this.shade(
        -NEAR_MARGIN_M,
        -NEAR_MARGIN_M,
        terrain.localWidth + NEAR_MARGIN_M * 2,
        terrain.localHeight + NEAR_MARGIN_M * 2,
        NEAR_CELL_M,
        true,
      ),
    );

    // The neighbourhood reaches further than the hill's own layers and has real road widths.
    const near = hill.neighbourhood;
    const roads = near
      ? near.roads
      : hill.roads.map((road) => ({ width: 6, points: road.local.map((p) => [p.x, p.z] as [number, number]) }));
    for (const road of roads) {
      const path = new Path2D();
      road.points.forEach(([x, z], i) => (i ? path.lineTo(x, z) : path.moveTo(x, z)));
      this.roads.push({ path, width: road.width });
    }
    const rings = near ? near.buildings : hill.buildings.map((b) => b.local.map((p) => [p.x, p.z] as [number, number]));
    for (const ring of rings) {
      ring.forEach(([x, z], i) => (i ? this.houses.lineTo(x, z) : this.houses.moveTo(x, z)));
      this.houses.closePath();
    }

    this.trees = [...hill.trees].sort((a, b) => a.z - b.z);
    this.standing = [
      standingTree('#3f6157', '#56796d', '#eef4f8'),
      standingTree('#38584f', '#4d7064', '#e6eef4'),
      standingTree('#4b6b5c', '#648573', '#f2f6f9'),
    ];
    this.crowns = [crown('#557a6d', '#7c9d90'), crown('#4b6f63', '#739488'), crown('#5f8374', '#88a799')];
  }

  private shade(x: number, z: number, width: number, height: number, cell: number, fine: boolean): Ground {
    const { land } = this.hill;
    const cols = Math.floor(width / cell) + 1;
    const rows = Math.floor(height / cell) + 1;
    const heights = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) heights[r * cols + c] = land.elevationAt(x + c * cell, z + r * cell);
    }
    const canvas = document.createElement('canvas');
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(cols, rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const px = x + c * cell;
        const pz = z + r * cell;
        const reach = fine ? clamp(1 + Math.round(land.outside(px, pz) / 8), 1, COARSE_STEP) : 1;
        const c0 = Math.max(0, c - reach);
        const c1 = Math.min(cols - 1, c + reach);
        const r0 = Math.max(0, r - reach);
        const r1 = Math.min(rows - 1, r + reach);
        const sx = (heights[r * cols + c1] - heights[r * cols + c0]) / ((c1 - c0) * cell);
        const sz = (heights[r1 * cols + c] - heights[r0 * cols + c]) / ((r1 - r0) * cell);
        const [red, green, blue] = snowColour(sx, sz, land.around?.coverAt(px, pz) ?? 0);
        const p = (r * cols + c) * 4;
        image.data[p] = red;
        image.data[p + 1] = green;
        image.data[p + 2] = blue;
        // The fine ground fades into the coarse one under it.
        const edge = Math.min(c, r, cols - 1 - c, rows - 1 - r) * cell;
        image.data[p + 3] = fine && land.around ? 255 * clamp(edge / 120, 0, 1) : 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    if (fine) this.traceContours(heights, cols, rows, x, z, cell);
    return { canvas, x: x - cell / 2, z: z - cell / 2, width: cols * cell, height: rows * cell };
  }

  private traceContours(heights: Float32Array, cols: number, rows: number, x: number, z: number, cell: number): void {
    // Every second point: the fine grid's small bumps would make the lines shiver.
    const c2 = Math.floor((cols + 1) / 2);
    const r2 = Math.floor((rows + 1) / 2);
    const half = new Float32Array(c2 * r2);
    let low = Infinity;
    let high = -Infinity;
    for (let r = 0; r < r2; r++) {
      for (let c = 0; c < c2; c++) {
        const h = heights[r * 2 * cols + c * 2];
        half[r * c2 + c] = h;
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
    }
    for (let level = Math.ceil(low / CONTOUR_M) * CONTOUR_M; level < high; level += CONTOUR_M) {
      const pieces = contourAt(half, c2, r2, level + 0.001);
      const path = new Path2D();
      for (let i = 0; i < pieces.length; i += 4) {
        path.moveTo(x + pieces[i] * cell * 2, z + pieces[i + 1] * cell * 2);
        path.lineTo(x + pieces[i + 2] * cell * 2, z + pieces[i + 3] * cell * 2);
      }
      this.contours.push({ path, index: level % INDEX_CONTOUR_M === 0 });
    }
  }

  draw(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    transform: BasemapTransform,
    options: BasemapOptions,
  ): void {
    const { scale, offsetX, offsetY } = transform;
    ctx.save();
    ctx.fillStyle = '#eef3f9';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    for (const g of this.grounds) ctx.drawImage(g.canvas, g.x, g.z, g.width, g.height);

    if (options.standing && scale > 0.5) {
      for (const { path, index } of this.contours) {
        ctx.strokeStyle = index ? 'rgba(74, 108, 160, 0.42)' : 'rgba(74, 108, 160, 0.2)';
        ctx.lineWidth = (index ? 1.1 : 0.8) / scale;
        ctx.stroke(path);
      }
    }

    if (options.built) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#a7b3c6';
      for (const { path, width: w } of this.roads) {
        ctx.lineWidth = Math.max(w, 2.2 / scale) + 1.6 / scale;
        ctx.stroke(path);
      }
      ctx.strokeStyle = '#d3dae5';
      for (const { path, width: w } of this.roads) {
        ctx.lineWidth = Math.max(w, 2.2 / scale);
        ctx.stroke(path);
      }
      ctx.save();
      ctx.translate(2.2, 2.2);
      ctx.fillStyle = 'rgba(72, 92, 138, 0.3)';
      ctx.fill(this.houses);
      ctx.restore();
      ctx.fillStyle = '#ded6d1';
      ctx.fill(this.houses);
      if (scale > 0.5) {
        ctx.strokeStyle = '#a79f9f';
        ctx.lineWidth = 0.8 / scale;
        ctx.stroke(this.houses);
      }
    }
    ctx.restore();

    if (options.trees) this.drawTrees(ctx, width, height, transform, options.standing);
  }

  private drawTrees(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    { scale, offsetX, offsetY }: BasemapTransform,
    standing: boolean,
  ): void {
    const margin = 30 * scale;
    const sprites = standing ? this.standing : this.crowns;
    for (let i = 0; i < this.trees.length; i++) {
      const tree = this.trees[i];
      const x = tree.x * scale + offsetX;
      const y = tree.z * scale + offsetY;
      if (x < -margin || y < -margin || x > width + margin || y > height + margin) continue;
      const sprite = sprites[i % sprites.length];
      if (standing) {
        const h = Math.max(4, tree.heightM * 0.72 * scale);
        const w = Math.max(2.8, Math.max(tree.crownM * 1.25, tree.heightM * 0.36) * scale);
        ctx.drawImage(sprite, x - w / 2, y - h, w, h);
      } else {
        const d = Math.max(2, tree.crownM * 1.9 * scale);
        ctx.drawImage(sprite, x - d * 0.44, y - d * 0.44, d, d);
      }
    }
  }
}

const drawn = new WeakMap<Hill, WinterBasemap>();

/** The trail map and the ride share one: shading the ground is the slow part. */
export function winterBasemapOf(hill: Hill): WinterBasemap {
  let map = drawn.get(hill);
  if (!map) drawn.set(hill, (map = new WinterBasemap(hill)));
  return map;
}

/** Downhill arrows along a run: [x, z, direction x, direction z], `gapM` metres apart. */
export function arrowsAlong(line: readonly Vec2[], gapM: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  let next = gapM / 2;
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length === 0) continue;
    const dx = (b.x - a.x) / length;
    const dz = (b.z - a.z) / length;
    while (next <= walked + length) {
      const t = next - walked;
      out.push([a.x + dx * t, a.z + dz * t, dx, dz]);
      next += gapM;
    }
    walked += length;
  }
  return out;
}
