/**
 * The snow surface: the hill's own grid, the seam around it, and the land beyond. A hill of up to
 * `WHOLE_GROUND_CELLS` heights is one mesh of every height; a larger one is drawn in tiles, each as
 * fine as its distance from the rider needs (`TerrainTiles`), with skirts that hide the step between
 * a fine tile and a coarse one.
 */

import * as THREE from 'three';
import type { Hill } from '../../hill/loadHill';
import { SEAM_M, type HillTree } from '../../terrain/surroundings';
import type { Terrain } from '../../terrain/terrain';
import type { Atmosphere } from './atmosphere';
import { cutMesh } from './cells';
import { PALETTE, SUN_DIR } from './light';
import type { NightLights } from './nightLights';
import type { RunField } from './runField';
import { createSnowMaterial } from './snowMaterial';
import { shapedHeight, type SnowShape } from './snowShapes';
import { bakeSun } from './sunBake';
import type { SnowTracks } from './tracks';

const FOREST = new THREE.Color('#4d5f5c');
/** Up to this many heights, the hill is one mesh of all of them, as it always was. */
export const WHOLE_GROUND_CELLS = 300_000;
/** A tile's side, in the hill's cells. */
export const TILE_CELLS = 64;
/** How many cells a tile's vertices step at a distance (metres) from the rider: finest within the first. */
export const TILE_DETAIL: readonly { withinM: number; step: number }[] = [
  { withinM: 360, step: 1 },
  { withinM: 800, step: 2 },
  { withinM: 1700, step: 4 },
  { withinM: 3600, step: 8 },
  { withinM: Infinity, step: 16 },
];
/** Time a frame may spend making tiles, ms. */
const TILE_BUDGET_MS = 1.5;
/** Tile meshes kept made beyond those in use, so turning back makes none again. */
const TILE_CACHE = 400;
/** The cells the small hill's ground, and the collar and the land past any hill, are cut into (`cutMesh`). */
const GROUND_CELL_M = 160;
const LAND_CELL_M = 1400;
const SNOWY_FOREST = new THREE.Color('#8d97a6');

function hash(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** The paint, and a way to bake its shadows again for another sun. */
interface GroundPaint {
  texture: THREE.DataTexture;
  rebake(sun: { x: number; y: number; z: number }): void;
}

/** Roads and forest floor as paint, and the baked sun in its alpha. */
function paintGround(
  hill: Hill,
  trees: HillTree[],
  origin: THREE.Vector2,
  span: number,
  size: number,
  sunDir: THREE.Vector3,
): GroundPaint {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas is not available');
  const scale = size / span;
  const trace = (points: [number, number][]) => {
    ctx.beginPath();
    points.forEach(([x, z], i) => {
      const px = (x - origin.x) * scale;
      const pz = (z - origin.y) * scale;
      if (i === 0) ctx.moveTo(px, pz);
      else ctx.lineTo(px, pz);
    });
  };

  // Building footprints first, read back as "something stands here".
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#fff';
  for (const ring of hill.neighbourhood?.buildings ?? []) {
    trace(ring);
    ctx.fill();
  }
  const built = ctx.getImageData(0, 0, size, size).data;

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(120, 122, 150, 0.2)';
  for (const tree of trees) {
    const x = (tree.x - origin.x) * scale;
    const y = (tree.z - origin.y) * scale;
    const radius = tree.crownM * 1.3 * scale;
    if (radius < 0.75) {
      // A mountain's crowns are smaller than a pixel here: a square of the same area is the same shade, and far quicker.
      const side = radius * Math.sqrt(Math.PI);
      ctx.fillRect(x - side / 2, y - side / 2, side, side);
      continue;
    }
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const road of hill.neighbourhood?.roads ?? []) {
    trace(road.points);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = (road.width + 4) * scale;
    ctx.stroke();
    ctx.strokeStyle = '#a7a9bd';
    ctx.lineWidth = road.width * scale;
    ctx.stroke();
  }
  const image = ctx.getImageData(0, 0, size, size);

  const ground = new Float32Array(size * size);
  const tops = new Float32Array(size * size);
  const cell = span / size;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const i = r * size + c;
      ground[i] = hill.land.elevationAt(origin.x + (c + 0.5) * cell, origin.y + (r + 0.5) * cell);
      tops[i] = ground[i] + (built[i * 4] > 127 ? 5.5 : 0);
    }
  }
  for (const tree of trees) {
    const cx = (tree.x - origin.x) / cell;
    const cz = (tree.z - origin.y) / cell;
    const reach = tree.crownM / cell;
    const base = hill.land.elevationAt(tree.x, tree.z);
    for (let r = Math.max(0, Math.floor(cz - reach)); r <= Math.min(size - 1, Math.ceil(cz + reach)); r++) {
      for (let c = Math.max(0, Math.floor(cx - reach)); c <= Math.min(size - 1, Math.ceil(cx + reach)); c++) {
        const d = Math.hypot(c + 0.5 - cx, r + 0.5 - cz) / Math.max(1, reach);
        if (d > 1) continue;
        const i = r * size + c;
        tops[i] = Math.max(tops[i], base + tree.heightM * (1 - d * 0.75));
      }
    }
  }
  const data = new Uint8Array(image.data.buffer.slice(0));
  const bake = (towards: { x: number; y: number; z: number }) => {
    const sun = bakeSun({ size, cellM: cell, ground, tops, sun: towards });
    for (let i = 0; i < sun.length; i++) data[i * 4 + 3] = sun[i];
  };
  bake(sunDir);

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return {
    texture,
    rebake(towards) {
      // A sun at or under the horizon lights nothing directly: the last shadows stay, unseen.
      if (towards.y <= 0.005) return;
      bake(towards);
      texture.needsUpdate = true;
    },
  };
}

/** A mesh as plain numbers, in the hill's frame: positions, normals and linear colours by vertex. */
export interface Surface {
  positions: number[];
  normals: number[];
  colors: number[];
  indices: number[];
}

/**
 * The snow of each jump and mogul field, one patch each: a 0.4 m grid over its box, just above the
 * shaped surface, with quads only where the snow is raised. The ride draws these over the ground;
 * a host drawing the ride elsewhere is given the same patches (`rideParts.ts`).
 */
export function shapedSnow(terrain: Pick<Terrain, 'elevationAt'>, shapes: SnowShape[]): Surface[] {
  return shapes.map(({ box }) => {
    const cell = 0.4;
    const cols = Math.ceil((box.x1 - box.x0) / cell) + 1;
    const rows = Math.ceil((box.z1 - box.z0) / cell) + 1;
    const patch: Surface = { positions: [], normals: [], colors: [], indices: [] };
    const lift: number[] = [];
    const top = (x: number, z: number) => terrain.elevationAt(x, z) + shapedHeight(shapes, x, z);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = box.x0 + c * cell;
        const z = box.z0 + r * cell;
        lift.push(shapedHeight(shapes, x, z));
        const nx = top(x - 0.3, z) - top(x + 0.3, z);
        const nz = top(x, z - 0.3) - top(x, z + 0.3);
        const len = Math.hypot(nx, 0.6, nz);
        patch.positions.push(x, top(x, z) + 0.004, z);
        patch.normals.push(nx / len, 0.6 / len, nz / len);
        patch.colors.push(0.93, 0.95, 1);
        if (r === 0 || c === 0) continue;
        const d = r * cols + c;
        const corners = [d - cols - 1, d - cols, d - 1, d];
        if (corners.some((k) => lift[k] > 0)) patch.indices.push(d - cols - 1, d - 1, d - cols, d - cols, d - 1, d);
      }
    }
    return patch;
  });
}

function toMesh(surface: Surface, material: THREE.Material, name: string): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(surface.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(surface.normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(surface.colors, 3));
  geometry.setIndex(surface.indices);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  return mesh;
}

export interface GroundOptions {
  field: RunField;
  shapes: SnowShape[];
  trees: HillTree[];
  tracks: SnowTracks;
  paintSize: number;
  /** The light to bake and glint by; the ride's own when absent. */
  atmosphere?: Atmosphere;
  /** The hill's lamps by night. */
  pools?: NightLights['uniforms'];
  /** Where the rider starts, for the first tiles of a large hill. */
  start?: { x: number; z: number };
}

/**
 * The ground, a way to bake its long shadows again when the sun moves (`Atmosphere`), to give it the
 * run field round the rider on a large hill, and to keep its tiles as fine as the rider's place needs.
 */
export type RideGroundMesh = THREE.Group & {
  rebakeSun(sun: { x: number; y: number; z: number }): void;
  setField(field: RunField): void;
  /** All at once when `now`, as when the ride starts or the rider is moved. */
  follow(x: number, z: number, now?: boolean): void;
};

/** Which step a tile's vertices take at a distance from the rider. */
export function tileStep(distanceM: number): number {
  return TILE_DETAIL.find(({ withinM }) => distanceM < withinM)!.step;
}

/** The rows or columns a tile of `step` uses from `from` to `to`, both edges always included. */
export function tileLines(from: number, to: number, step: number): number[] {
  const lines: number[] = [];
  for (let i = from; i < to; i += step) lines.push(i);
  lines.push(to);
  return lines;
}

/**
 * The hill's grid in tiles: each made when first needed at the step its distance asks for, and kept
 * for a while after. `follow` changes the tiles that need another step, the nearest first, within a
 * frame's budget, so the ground is never rebuilt in one frame.
 */
class TerrainTiles {
  readonly group = new THREE.Group();
  private readonly cols: number;
  private readonly rows: number;
  private readonly meshes: THREE.Mesh[] = [];
  private readonly steps: number[] = [];
  private readonly made = new Map<string, { geometry: THREE.BufferGeometry; used: number }>();
  private frame = 0;

  constructor(
    private readonly terrain: Terrain,
    private readonly land: Hill['land'],
    material: THREE.Material,
  ) {
    this.group.name = 'terrain';
    this.cols = Math.ceil((terrain.width - 1) / TILE_CELLS);
    this.rows = Math.ceil((terrain.height - 1) / TILE_CELLS);
    for (let i = 0; i < this.cols * this.rows; i++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      mesh.name = `terrain-tile-${i}`;
      mesh.receiveShadow = true;
      this.meshes.push(mesh);
      this.steps.push(0);
      this.group.add(mesh);
    }
  }

  /** Brings every tile to the step its distance from (x, z) asks for; all at once when `now`. */
  follow(x: number, z: number, now = false): void {
    this.frame++;
    const p = this.terrain.pixelSize;
    const wanted: { tile: number; step: number; distance: number }[] = [];
    for (let tr = 0; tr < this.rows; tr++) {
      for (let tc = 0; tc < this.cols; tc++) {
        const tile = tr * this.cols + tc;
        const x0 = tc * TILE_CELLS * p;
        const z0 = tr * TILE_CELLS * p;
        const side = TILE_CELLS * p;
        const distance = Math.hypot(Math.max(x0 - x, 0, x - x0 - side), Math.max(z0 - z, 0, z - z0 - side));
        const step = tileStep(distance);
        if (step !== this.steps[tile]) wanted.push({ tile, step, distance });
      }
    }
    wanted.sort((a, b) => a.distance - b.distance);
    const until = performance.now() + TILE_BUDGET_MS;
    for (const { tile, step } of wanted) {
      if (!now && performance.now() > until) break;
      this.meshes[tile].geometry = this.geometry(tile, step);
      this.steps[tile] = step;
    }
    for (let tile = 0; tile < this.meshes.length; tile++) {
      const entry = this.made.get(`${tile}:${this.steps[tile]}`);
      if (entry) entry.used = this.frame;
    }
    if (this.made.size > this.meshes.length + TILE_CACHE) this.forget();
  }

  /** Lets go of the longest-unused tile meshes not in use. */
  private forget(): void {
    const unused = [...this.made.entries()]
      .filter(([key]) => {
        const [tile, step] = key.split(':').map(Number);
        return this.steps[tile] !== step;
      })
      .sort((a, b) => a[1].used - b[1].used);
    for (const [key, { geometry }] of unused.slice(0, this.made.size - this.meshes.length - TILE_CACHE / 2)) {
      geometry.dispose();
      this.made.delete(key);
    }
  }

  private geometry(tile: number, step: number): THREE.BufferGeometry {
    const key = `${tile}:${step}`;
    const known = this.made.get(key);
    if (known) return known.geometry;
    const { terrain, land } = this;
    const p = terrain.pixelSize;
    const tc = tile % this.cols;
    const tr = Math.floor(tile / this.cols);
    const cs = tileLines(tc * TILE_CELLS, Math.min((tc + 1) * TILE_CELLS, terrain.width - 1), step);
    const rs = tileLines(tr * TILE_CELLS, Math.min((tr + 1) * TILE_CELLS, terrain.height - 1), step);
    const n = cs.length * rs.length;
    const edge = 2 * (cs.length + rs.length) - 4;
    const positions = new Float32Array((n + edge) * 3);
    const normals = new Float32Array((n + edge) * 3);
    const colors = new Float32Array((n + edge) * 3).fill(1);
    const indices: number[] = [];
    const d = step * p;
    let v = 0;
    const put = (c: number, r: number, drop: number) => {
      const x = c * p;
      const z = r * p;
      const nx = land.elevationAt(x - d, z) - land.elevationAt(x + d, z);
      const nz = land.elevationAt(x, z - d) - land.elevationAt(x, z + d);
      const len = Math.hypot(nx, 2 * d, nz);
      positions.set([x, terrain.heights[r * terrain.width + c] - drop, z], v * 3);
      normals.set([nx / len, (2 * d) / len, nz / len], v * 3);
      colors.set([0.93, 0.95, 1], v * 3);
      return v++;
    };
    for (const r of rs) for (const c of cs) put(c, r, 0);
    const at = (i: number, j: number) => j * cs.length + i;
    for (let j = 1; j < rs.length; j++) {
      for (let i = 1; i < cs.length; i++) {
        const a = at(i - 1, j - 1);
        const b = at(i, j - 1);
        const c = at(i - 1, j);
        const e = at(i, j);
        indices.push(a, c, b, b, c, e);
      }
    }
    // A skirt hangs from the edge, deep enough to close the gap to a coarser neighbour.
    const drop = d * 0.6 + 1;
    const rim: number[] = [];
    for (let i = 0; i < cs.length; i++) rim.push(at(i, 0));
    for (let j = 1; j < rs.length; j++) rim.push(at(cs.length - 1, j));
    for (let i = cs.length - 2; i >= 0; i--) rim.push(at(i, rs.length - 1));
    for (let j = rs.length - 2; j > 0; j--) rim.push(at(0, j));
    const low = rim.map((k) => put(Math.round(positions[k * 3] / p), Math.round(positions[k * 3 + 2] / p), drop));
    for (let k = 0; k < rim.length; k++) {
      const a = rim[k];
      const b = rim[(k + 1) % rim.length];
      indices.push(a, low[k], b, b, low[k], low[(k + 1) % rim.length]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions.subarray(0, v * 3), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals.subarray(0, v * 3), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors.subarray(0, v * 3), 3));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    this.made.set(key, { geometry, used: this.frame });
    return geometry;
  }
}

export function createGround(
  hill: Hill,
  { field, shapes, trees, tracks, paintSize, atmosphere, pools, start }: GroundOptions,
): RideGroundMesh {
  const { terrain, land } = hill;
  const span = hill.meta.trees?.spanM ?? Math.max(terrain.localWidth, terrain.localHeight);
  const origin = new THREE.Vector2(hill.meta.trees?.x ?? 0, hill.meta.trees?.z ?? 0);

  const fieldTexture = new THREE.DataTexture(
    field.half ?? Uint16Array.from(field.data, THREE.DataUtils.toHalfFloat),
    field.width,
    field.height,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  fieldTexture.magFilter = fieldTexture.minFilter = THREE.LinearFilter;
  fieldTexture.needsUpdate = true;
  const fieldOrigin = new THREE.Vector2(field.x ?? 0, field.z ?? 0);
  const fieldSize = new THREE.Vector2((field.width - 1) * field.cellM, (field.height - 1) * field.cellM);

  const sunDir = atmosphere?.sunDir ?? SUN_DIR;
  const paint = paintGround(hill, trees, origin, span, paintSize, sunDir);
  const material = createSnowMaterial({
    field: fieldTexture,
    fieldSize,
    fieldOrigin,
    paint: paint.texture,
    paintOrigin: origin,
    paintSpan: span,
    tracks: tracks.texture,
    tracksCentre: tracks.centre,
    tracksSpan: tracks.spanM,
    sunDir,
    pools,
  });

  let tiles: TerrainTiles | null = null;
  const group: RideGroundMesh = Object.assign(new THREE.Group(), {
    rebakeSun: (sun: { x: number; y: number; z: number }) => paint.rebake(sun),
    setField(next: RunField) {
      const image = fieldTexture.image as { data: Uint16Array; width: number; height: number };
      fieldTexture.image = {
        data: next.half ?? Uint16Array.from(next.data, THREE.DataUtils.toHalfFloat),
        width: next.width,
        height: next.height,
      } as typeof image;
      fieldTexture.needsUpdate = true;
      fieldOrigin.set(next.x ?? 0, next.z ?? 0);
      fieldSize.set((next.width - 1) * next.cellM, (next.height - 1) * next.cellM);
    },
    follow(x: number, z: number, now = false) {
      tiles?.follow(x, z, now);
    },
  });
  group.name = 'ground';
  const push = (s: Surface, x: number, y: number, z: number, step: number, tint: THREE.Color | null = null) => {
    const nx = land.elevationAt(x - step, z) - land.elevationAt(x + step, z);
    const nz = land.elevationAt(x, z - step) - land.elevationAt(x, z + step);
    const len = Math.hypot(nx, 2 * step, nz);
    s.positions.push(x, y, z);
    s.normals.push(nx / len, (2 * step) / len, nz / len);
    s.colors.push(tint?.r ?? 0.93, tint?.g ?? 0.95, tint?.b ?? 1);
  };
  const empty = (): Surface => ({ positions: [], normals: [], colors: [], indices: [] });
  const quad = (s: Surface, a: number, b: number, c: number, d: number) => s.indices.push(a, c, b, b, c, d);

  // The hill itself: every height in one mesh, or tiles as fine as their distance needs.
  if (terrain.width * terrain.height <= WHOLE_GROUND_CELLS) {
    const inner = empty();
    for (let r = 0; r < terrain.height; r++) {
      for (let c = 0; c < terrain.width; c++) {
        push(inner, c * terrain.pixelSize, terrain.heights[r * terrain.width + c], r * terrain.pixelSize, terrain.pixelSize);
        if (r > 0 && c > 0) {
          const d = r * terrain.width + c;
          quad(inner, d - terrain.width - 1, d - terrain.width, d - 1, d);
        }
      }
    }
    group.add(...cutMesh(toMesh(inner, material, 'terrain'), GROUND_CELL_M));
  } else {
    tiles = new TerrainTiles(terrain, land, material);
    tiles.follow(start?.x ?? terrain.localWidth / 2, start?.z ?? terrain.localHeight / 2, true);
    group.add(tiles.group);
  }

  // Shaped snow is finer than the hill's grid, so it gets a mesh of its own on top.
  for (const patch of shapedSnow(terrain, shapes)) {
    const mesh = toMesh(patch, material, 'shaped-snow');
    mesh.castShadow = true;
    group.add(mesh);
  }
  if (!land.around) return group;

  // A collar that starts on the hill's own edge points and ends under the coarse grid.
  const collar = empty();
  const edge: { x: number; z: number; ox: number; oz: number }[] = [];
  const w = terrain.localWidth;
  const h = terrain.localHeight;
  const p = terrain.pixelSize;
  const corner = (x: number, z: number, from: number) => {
    for (let k = 0; k <= 6; k++) {
      const a = from + (k / 6) * (Math.PI / 2);
      edge.push({ x, z, ox: Math.cos(a), oz: Math.sin(a) });
    }
  };
  for (let x = 0; x < w; x += p) edge.push({ x, z: 0, ox: 0, oz: -1 });
  corner(w, 0, -Math.PI / 2);
  for (let z = 0; z < h; z += p) edge.push({ x: w, z, ox: 1, oz: 0 });
  corner(w, h, 0);
  for (let x = w; x > 0; x -= p) edge.push({ x, z: h, ox: 0, oz: 1 });
  corner(0, h, Math.PI / 2);
  for (let z = h; z > 0; z -= p) edge.push({ x: 0, z, ox: -1, oz: 0 });
  corner(0, 0, Math.PI);
  const rings = [0, 2, 5, 9, 14, 20, 27, 35, 44, 54, SEAM_M + 6, SEAM_M + 20];
  const overlapFrom = 62;
  rings.forEach((distance, k) => {
    for (const e of edge) {
      const x = e.x + e.ox * distance;
      const z = e.z + e.oz * distance;
      push(collar, x, land.elevationAt(x, z) - Math.max(0, distance - overlapFrom) * 0.16, z, 3);
    }
    if (k === 0) return;
    for (let i = 0; i < edge.length; i++) {
      const j = (i + 1) % edge.length;
      const near = (k - 1) * edge.length;
      const far = k * edge.length;
      collar.indices.push(near + i, near + j, far + i, near + j, far + j, far + i);
    }
  });
  group.add(...cutMesh(toMesh(collar, material, 'terrain-collar'), LAND_CELL_M));

  // The land beyond. Past the mapped trees, the canopy itself is the surface.
  const outer = empty();
  const { grid, cellM, x: x0, z: z0 } = land.around;
  const tint = new THREE.Color();
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const x = x0 + c * cellM;
      const z = z0 + r * cellM;
      const past = Math.max(origin.x - x, x - origin.x - span, origin.y - z, z - origin.y - span);
      const cover = past > -cellM ? land.around.coverAt(x, z) : 0;
      const lift = cover * land.around.canopyAt(x, z) * (0.55 + 0.75 * hash(c, r));
      const wooded = Math.min(1, cover * 1.25);
      tint.copy(FOREST).lerp(SNOWY_FOREST, hash(r, c) * 0.7);
      tint.setRGB(0.93 + (tint.r - 0.93) * wooded, 0.95 + (tint.g - 0.95) * wooded, 1 + (tint.b - 1) * wooded);
      push(outer, x, land.elevationAt(x, z) + lift, z, cellM / 2, tint);
      if (r === 0 || c === 0) continue;
      const hidden = [x - cellM, x].every((v) => v > -44 && v < w + 44) && [z - cellM, z].every((v) => v > -44 && v < h + 44);
      const d = r * grid + c;
      if (!hidden) quad(outer, d - grid - 1, d - grid, d - 1, d);
    }
  }
  group.add(...cutMesh(toMesh(outer, material, 'surroundings'), LAND_CELL_M));

  // Haze-coloured land from the edge of the data to the horizon.
  const rim = empty();
  const mid = { x: x0 + land.around.spanM / 2, z: z0 + land.around.spanM / 2 };
  const half = land.around.spanM / 2;
  for (let k = 0; k <= 96; k++) {
    const a = (k / 96) * Math.PI * 2;
    const reach = half / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    for (const far of [0.98, 4]) {
      const x = mid.x + Math.cos(a) * reach * far;
      const z = mid.z + Math.sin(a) * reach * far;
      push(rim, x, land.around.elevationAt(x, z) + (far > 1 ? 4 : 2), z, 400, FOREST);
    }
    if (k > 0) quad(rim, k * 2 - 2, k * 2, k * 2 - 1, k * 2 + 1);
  }
  const rimMesh = toMesh(rim, new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.haze).lerp(new THREE.Color(PALETTE.horizon), 0.5), side: THREE.DoubleSide }), 'rim');
  rimMesh.receiveShadow = false;
  group.add(rimMesh);
  return group;
}
