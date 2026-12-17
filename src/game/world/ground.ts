/** The snow surface: the hill's 2 m grid, the seam around it, and 5.8 km of land beyond. */

import * as THREE from 'three';
import type { Hill } from '../../hill/loadHill';
import { SEAM_M, type HillTree } from '../../terrain/surroundings';
import type { Terrain } from '../../terrain/terrain';
import type { Atmosphere } from './atmosphere';
import { PALETTE, SUN_DIR } from './light';
import type { RunField } from './runField';
import { createSnowMaterial } from './snowMaterial';
import { shapedHeight, type SnowShape } from './snowShapes';
import { bakeSun } from './sunBake';
import type { SnowTracks } from './tracks';

const FOREST = new THREE.Color('#4d5f5c');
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
    ctx.beginPath();
    ctx.arc((tree.x - origin.x) * scale, (tree.z - origin.y) * scale, tree.crownM * 1.3 * scale, 0, Math.PI * 2);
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
}

/** The ground, and a way to bake its long shadows again when the sun moves (`Atmosphere`). */
export type RideGroundMesh = THREE.Group & { rebakeSun(sun: { x: number; y: number; z: number }): void };

export function createGround(
  hill: Hill,
  { field, shapes, trees, tracks, paintSize, atmosphere }: GroundOptions,
): RideGroundMesh {
  const { terrain, land } = hill;
  const span = hill.meta.trees?.spanM ?? Math.max(terrain.localWidth, terrain.localHeight);
  const origin = new THREE.Vector2(hill.meta.trees?.x ?? 0, hill.meta.trees?.z ?? 0);

  const fieldTexture = new THREE.DataTexture(
    Uint16Array.from(field.data, THREE.DataUtils.toHalfFloat),
    field.width,
    field.height,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  fieldTexture.magFilter = fieldTexture.minFilter = THREE.LinearFilter;
  fieldTexture.needsUpdate = true;

  const sunDir = atmosphere?.sunDir ?? SUN_DIR;
  const paint = paintGround(hill, trees, origin, span, paintSize, sunDir);
  const material = createSnowMaterial({
    field: fieldTexture,
    fieldSize: new THREE.Vector2((field.width - 1) * field.cellM, (field.height - 1) * field.cellM),
    paint: paint.texture,
    paintOrigin: origin,
    paintSpan: span,
    tracks: tracks.texture,
    tracksCentre: tracks.centre,
    tracksSpan: tracks.spanM,
    sunDir,
  });

  const group = Object.assign(new THREE.Group(), { rebakeSun: (sun: { x: number; y: number; z: number }) => paint.rebake(sun) });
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

  // The hill itself.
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
  group.add(toMesh(inner, material, 'terrain'));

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
  group.add(toMesh(collar, material, 'terrain-collar'));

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
  group.add(toMesh(outer, material, 'surroundings'));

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
