/** Houses around the hill, and what stands along the runs. The lifts are in `lifts/`. */

import * as THREE from 'three';
import type { Hill } from '../../hill/loadHill';
import { difficultyStyle } from '../../hill/format';
import type { Vec2 } from '../../hill/types';
import type { Land } from '../../terrain/surroundings';
import { groomingOf } from '../../hill/grooming';
import { insideOrBy } from '../liftRide';
import type { Rail } from '../riding';
import { LineReach } from './lineReach';
import { paint, type P3, type Shapes } from './lifts/shapes';
import { besideRun, isPark } from './snowShapes';
export { distanceToPath } from './lineReach';

const SNOW = new THREE.Color('#eef2fb');
/** A room with the light on, through its window. */
const HOME = paint('#f2ad58');
const WALLS = ['#8b7a70', '#a39789', '#6f7a83', '#8a5f52', '#b0a79a', '#5f6b62', '#7d7468'].map((c) => new THREE.Color(c));

interface Station extends Vec2 {
  /** Unit direction of travel. */
  tx: number;
  tz: number;
}

/** Evenly spaced points along a line, each with its direction. */
export function stations(line: Vec2[], step: number): Station[] {
  const out: Station[] = [];
  let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const len = Math.hypot(line[i].x - a.x, line[i].z - a.z);
    if (len < 1e-6) continue;
    const tx = (line[i].x - a.x) / len;
    const tz = (line[i].z - a.z) / len;
    let d = carry;
    for (; d < len; d += step) out.push({ x: a.x + tx * d, z: a.z + tz * d, tx, tz });
    carry = d - len;
  }
  return out;
}

class Mesher {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];

  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color): void {
    for (const p of [a, b, c]) {
      this.positions.push(p.x, p.y, p.z);
      this.colors.push(color.r, color.g, color.b);
    }
  }

  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, color: THREE.Color): void {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  build(name: string): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }),
    );
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = name;
    return mesh;
  }
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Hip roof over a rectangle, under a slab of snow. */
function hipRoof(m: Mesher, at: (u: number, w: number) => Vec2, halfU: number, halfW: number, eave: number, pitch: number): void {
  const u = halfU + 0.5;
  const w = halfW + 0.5;
  const rise = Math.min(u, w) * pitch;
  const ridge = Math.max(0, u - w);
  const cross = Math.max(0, w - u);
  const p = (a: number, b: number, y: number) => {
    const q = at(a, b);
    return v(q.x, y, q.z);
  };
  const low = [p(-u, -w, eave), p(u, -w, eave), p(u, w, eave), p(-u, w, eave)];
  const mid = low.map((c) => v(c.x, eave + 0.32, c.z));
  const r0 = p(-ridge, -cross, eave + 0.32 + rise);
  const r1 = p(ridge, cross, eave + 0.32 + rise);
  for (let i = 0; i < 4; i++) m.quad(low[i], low[(i + 1) % 4], mid[(i + 1) % 4], mid[i], SNOW);
  if (u >= w) {
    m.quad(mid[0], mid[1], r1, r0, SNOW);
    m.quad(mid[2], mid[3], r0, r1, SNOW);
    m.tri(mid[1], mid[2], r1, SNOW);
    m.tri(mid[3], mid[0], r0, SNOW);
  } else {
    m.quad(mid[1], mid[2], r1, r0, SNOW);
    m.quad(mid[3], mid[0], r0, r1, SNOW);
    m.tri(mid[0], mid[1], r0, SNOW);
    m.tri(mid[2], mid[3], r1, SNOW);
  }
}

/** A house this near a lift's end is the lift's own station, which `lifts/` builds. */
const STATION_M = 3;

/**
 * Each house's outline on the ground: the neighbourhood's when the package has one, else the hill's buildings; without
 * the lifts' stations.
 */
export function houseFootprints(hill: Hill): [number, number][][] {
  const footprints = hill.neighbourhood?.buildings ?? hill.buildings.map((b) => b.local.map((p): [number, number] => [p.x, p.z]));
  const ends = hill.lifts.filter((lift) => lift.local.length > 1 && lift.aerialway !== 'magic_carpet').flatMap(({ local }) => [local[0], local[local.length - 1]]);
  return footprints.filter((ring) => {
    const outline = ring.map(([x, z]) => ({ x, z }));
    return outline.length < 3 || !ends.some(({ x, z }) => insideOrBy(x, z, outline, STATION_M));
  });
}

/** A footprint without its first corner said again at its end; null for what is no outline. */
function cornersOf(footprint: readonly [number, number][]): Vec2[] | null {
  const ring = footprint.map(([x, z]) => ({ x, z }));
  if (ring.length > 1 && Math.hypot(ring[0].x - ring[ring.length - 1].x, ring[0].z - ring[ring.length - 1].z) < 0.05) ring.pop();
  return ring.length < 3 ? null : ring;
}

const areaOf = (ring: readonly Vec2[]) => ring.reduce((sum, a, i) => sum + (a.x * ring[(i + 1) % ring.length].z - ring[(i + 1) % ring.length].x * a.z) / 2, 0);
const storeysOf = (area: number, n: number) => (area > 520 ? 5.5 : area < 45 ? 2.4 : 3.1 + ((n * 37) % 10) / 6);

/** The windows with someone home, by night: about half of each house's, the same ones every night. */
export function houseGlow(footprints: readonly [number, number][][], land: Land, glow: Shapes): void {
  glow.from(0, 0, 0);
  footprints.forEach((footprint, n) => {
    const ring = cornersOf(footprint);
    if (!ring) return;
    const area = areaOf(ring);
    // A shed has no window.
    if (Math.abs(area) < 45) return;
    const eave = Math.max(...ring.map((p) => land.elevationAt(p.x, p.z))) + storeysOf(Math.abs(area), n);
    const outward = area > 0 ? 1 : -1;
    let w = n * 7;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const long = Math.hypot(b.x - a.x, b.z - a.z);
      const [tx, tz] = [(b.x - a.x) / long, (b.z - a.z) / long];
      for (let d = 1.6; d + 1.2 < long; d += 3.1) {
        w += 1;
        if ((w * 2654435761) % 4294967296 > 4294967296 * 0.45) continue;
        const [ox, oz] = [tz * outward * 0.04, -tx * outward * 0.04];
        const at = (along: number, y: number): P3 => [a.x + tx * along + ox, y, a.z + tz * along + oz];
        const face = [at(d, eave - 1.9), at(d + 1.1, eave - 1.9), at(d + 1.1, eave - 0.9), at(d, eave - 0.9)];
        glow.face(outward > 0 ? face.reverse() : face, HOME);
      }
    });
  });
}

export function createHouses(footprints: [number, number][][], land: Land): THREE.Mesh {
  const m = new Mesher();
  footprints.forEach((footprint, n) => {
    const ring = cornersOf(footprint);
    if (!ring) return;
    let area = 0;
    let longest = 0;
    let ax = 1;
    let az = 0;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      area += (a.x * b.z - b.x * a.z) / 2;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len > longest) {
        longest = len;
        ax = (b.x - a.x) / len;
        az = (b.z - a.z) / len;
      }
    });
    area = Math.abs(area);
    if (area < 12) return;
    const us = ring.map((p) => p.x * ax + p.z * az);
    const ws = ring.map((p) => -p.x * az + p.z * ax);
    const [u0, u1, w0, w1] = [Math.min(...us), Math.max(...us), Math.min(...ws), Math.max(...ws)];
    const midU = (u0 + u1) / 2;
    const midW = (w0 + w1) / 2;
    const at = (u: number, w: number) => ({ x: (midU + u) * ax - (midW + w) * az, z: (midU + u) * az + (midW + w) * ax });
    const grounds = ring.map((p) => land.elevationAt(p.x, p.z));
    const boxy = area / ((u1 - u0) * (w1 - w0)) > 0.62 && area < 520;
    const eave = Math.max(...grounds) + storeysOf(area, n);
    const wall = WALLS[(n * 31) % WALLS.length];
    ring.forEach((a, i) => {
      const j = (i + 1) % ring.length;
      const b = ring[j];
      m.quad(v(a.x, grounds[i] - 1.5, a.z), v(b.x, grounds[j] - 1.5, b.z), v(b.x, eave, b.z), v(a.x, eave, a.z), wall);
    });
    if (boxy) {
      hipRoof(m, at, (u1 - u0) / 2, (w1 - w0) / 2, eave, 0.42 + ((n * 17) % 10) / 50);
      return;
    }
    const flat = ring.map((p) => new THREE.Vector2(p.x, p.z));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
      m.tri(v(ring[a].x, eave + 0.3, ring[a].z), v(ring[b].x, eave + 0.3, ring[b].z), v(ring[c].x, eave + 0.3, ring[c].z), SNOW);
    }
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      m.quad(v(a.x, eave, a.z), v(b.x, eave, b.z), v(b.x, eave + 0.3, b.z), v(a.x, eave + 0.3, a.z), SNOW);
    });
  });
  return m.build('houses');
}

function instanced(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  items: { x: number; y: number; z: number; turn?: number; color?: THREE.Color; tall?: number }[],
  name: string,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  const at = new THREE.Object3D();
  items.forEach((item, i) => {
    at.position.set(item.x, item.y, item.z);
    at.rotation.y = item.turn ?? 0;
    at.scale.set(1, item.tall ?? 1, 1);
    at.updateMatrix();
    mesh.setMatrixAt(i, at.matrix);
    if (item.color) mesh.setColorAt(i, item.color);
  });
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.name = name;
  return mesh;
}

const RAIL_RADIUS_M = 0.06;

/** The terrain park's rails, as ridden: the top of each tube, from its uphill end. */
export function parkRails(hill: Hill): Rail[] {
  const park = hill.runs.find(isPark);
  if (!park) return [];
  const rails: Rail[] = [];
  for (const [share, right] of [[0.3, 2.8], [0.5, 2.6], [0.72, 2.8]]) {
    const s = besideRun(park.local, share, right);
    const end = (d: number) => {
      const x = s.x + s.tx * d;
      const z = s.z + s.tz * d;
      return { x, y: hill.land.elevationAt(x, z) + 0.5 + RAIL_RADIUS_M, z };
    };
    const a = end(-3);
    const b = end(3);
    // Over a roll in the ground, lift the whole rail clear of it.
    const mid = end(0);
    const sunk = Math.max(0, mid.y - 0.15 - (a.y + b.y) / 2);
    rails.push({ a: { ...a, y: a.y + sunk }, b: { ...b, y: b.y + sunk } });
  }
  return rails;
}

/** Marker poles in each run's difficulty colour, bunting, and the terrain park's rails. */
export function createRunFurniture(hill: Hill): THREE.Group {
  const group = new THREE.Group();
  group.name = 'run-furniture';
  const { land, terrain, runs } = hill;
  const matte = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.7 });

  // Index once per width. Testing every segment and all the earlier poles for
  // each candidate cost more than building the rest of a large hill together.
  const edges = new Map<number, LineReach>();
  for (const run of runs) {
    const width = groomingOf(run).halfWidthM;
    if (!edges.has(width)) edges.set(width, new LineReach([], width));
    edges.get(width)!.add(run.local);
  }
  const runsByWidth = [...edges.values()];
  const placed = new LineReach([], 5);
  const poles: { x: number; y: number; z: number; color: THREE.Color }[] = [];
  for (const run of runs) {
    const color = new THREE.Color(difficultyStyle(run.difficulty).color);
    const edge = groomingOf(run).halfWidthM + 0.3;
    stations(run.local, 13).forEach((s, i) => {
      for (const side of [-1, 1]) {
        if (i === 0) continue;
        const x = s.x - s.tz * edge * side;
        const z = s.z + s.tx * edge * side;
        if (!terrain.contains(x, z, -2)) continue;
        if (runsByWidth.some((reach) => reach.near(x, z, false))) continue;
        if (placed.near(x, z, false)) continue;
        placed.addPoint({ x, z });
        poles.push({ x, y: land.elevationAt(x, z), z, color });
      }
    });
  }
  const shaft = new THREE.CylinderGeometry(0.02, 0.026, 1.7, 7).translate(0, 0.75, 0);
  const band = new THREE.CylinderGeometry(0.045, 0.045, 0.42, 10).translate(0, 1.42, 0);
  group.add(instanced(shaft, matte('#1f2329'), poles.map(({ x, y, z }) => ({ x, y, z })), 'marker-poles'));
  group.add(instanced(band, matte('#ffffff'), poles, 'marker-bands'));

  const park = runs.find(isPark);
  const others = runs.filter((run) => run !== park && run.lengthM > 95).sort((a, b) => b.lengthM - a.lengthM).slice(0, 4);
  const flagColors = ['#d8452f', '#f0a33a', '#f2ead8', '#2f7f8c', '#3c4f8f'].map((c) => new THREE.Color(c));
  const flags: { x: number; y: number; z: number; turn: number; color: THREE.Color }[] = [];
  const posts: { x: number; y: number; z: number }[] = [];
  const rope = new THREE.LineBasicMaterial({ color: '#4a4046' });
  [...(park ? [park] : []), ...others].forEach((run, n) => {
    const line = stations(run.local, 1);
    const s = line[Math.floor(line.length * [0.24, 0.45, 0.65][n % 3])];
    if (!s) return;
    const half = groomingOf(run).halfWidthM + 0.6;
    const end = (side: number) => {
      const x = s.x - s.tz * half * side;
      const z = s.z + s.tx * half * side;
      const y = land.elevationAt(x, z);
      posts.push({ x, y, z });
      return v(x, y + 4.1, z);
    };
    const a = end(-1);
    const b = end(1);
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      const p = a.clone().lerp(b, t);
      p.y -= 0.75 * (1 - (2 * t - 1) ** 2);
      points.push(p);
      if (i > 0 && i < 30) flags.push({ x: p.x, y: p.y, z: p.z, turn: Math.atan2(s.tx, s.tz), color: flagColors[i % flagColors.length] });
    }
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), rope));
  });
  const pennant = new THREE.BufferGeometry();
  pennant.setAttribute('position', new THREE.Float32BufferAttribute([-0.17, 0, 0, 0.17, 0, 0, 0, -0.42, 0.05], 3));
  pennant.computeVertexNormals();
  group.add(
    instanced(pennant, new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide }), flags, 'bunting'),
    instanced(new THREE.CylinderGeometry(0.045, 0.06, 5, 8).translate(0, 1.7, 0), matte('#5a4436'), posts, 'bunting-posts'),
  );

  const metal = new THREE.MeshStandardMaterial({ color: '#c8472f', roughness: 0.35, metalness: 0.4 });
  for (const { a, b } of parkRails(hill)) {
    const from = v(a.x, a.y - RAIL_RADIUS_M, a.z);
    const run = v(b.x, b.y - RAIL_RADIUS_M, b.z).sub(from);
    const tube = new THREE.Mesh(new THREE.CapsuleGeometry(RAIL_RADIUS_M, run.length(), 4, 12), metal);
    tube.position.copy(from).addScaledVector(run, 0.5);
    tube.quaternion.setFromUnitVectors(v(0, 1, 0), run.clone().normalize());
    tube.castShadow = true;
    group.add(tube);
    for (const t of [0.1, 0.5, 0.9]) {
      const top = from.clone().addScaledVector(run, t);
      const height = top.y - land.elevationAt(top.x, top.z) + 0.4;
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.07, height, 0.07), metal);
      foot.position.set(top.x, top.y - height / 2, top.z);
      foot.castShadow = true;
      group.add(foot);
    }
  }
  return group;
}
