/**
 * The ride's own things for a host that draws the ride with an engine of its own, without a WebGL
 * context: the scenery as plain meshes, the rider as a figure posed by the same code as the ride's
 * own, and the spray as numbers (`SprayPuffs`). Everything is made by the builders the three.js
 * picture uses (`world/village.ts`, `world/ground.ts`, `rider.ts`) and then read out as numbers, so
 * the two pictures hold the same houses, lifts, poles, rails, jumps and rider.
 *
 * Frame: the hill's own, metres, `x` east, `y` up, `z` south. A 4 × 4 matrix is 16 numbers,
 * column-major (three.js's order).
 */

import * as THREE from 'three';
import type { Hill } from '../hill/loadHill';
import { ROUTE_COLOR } from '../map/mapRenderer';
import { clothes, piecesOf, type Piece } from './figure/clothes';
import { Rider, type Gear } from './rider';
import type { Point3, RiderPose, RideViewpoint, RideWorld } from './rideRenderer';
import { createFurniture } from './world/furniture';
import { shapedSnow, type Surface } from './world/ground';
import { hang, modelOf, riddenFrames, riddenModels } from './world/lifts/carriers';
import type { Carrier, LiftLine } from './world/lifts/liftLine';
import { createLifts } from './world/lifts/lifts';
import { painted } from './world/lifts/shapes';
import { createHouses, createRunFurniture, houseFootprints } from './world/village';

export { clearTrees } from './world/forest';
export { SprayPuffs, SPRAY_PUFFS, type SnowKind } from './world/sprayPuffs';

/** A mesh as numbers. */
export interface PlainMesh {
  id: string;
  /** x, y, z for each vertex. */
  positions: Float32Array;
  /** A unit normal for each vertex. */
  normals: Float32Array;
  /** Linear red, green, blue, 0 to 1, for each vertex: the material's colour baked in. */
  colors: Float32Array;
  /** Three for each triangle, counter-clockwise seen from the front. Two-sided materials come with both sides. */
  indices: Uint32Array;
  /** 16 numbers for each place it stands, mapping its positions into the hill's frame. Absent: once, as it is. */
  instances?: Float32Array;
  /** Drawn in its own colour, without light or shadow. */
  unlit?: true;
  /** Its vertices move each pose (the rider's clothes, the wingsuit's cloth): new positions come from `RiderFigure.shapes`. */
  reshaped?: true;
  /** 0 to 1. */
  roughness?: number;
}

/** How thick a line is drawn as a solid, metres across. */
const CABLE_M = 0.05;
/** A lift's rope, thicker than it is: an engine does not widen it with distance, and at its true size it breaks up past one tower. */
const HAUL_ROPE_M = 0.11;
/** Keep the suspension lines visible from the wider chase camera with the canopy open. */
const CORD_M = 0.032;

type Coloured = THREE.Material & { color?: THREE.Color; roughness?: number; vertexColors?: boolean };

function materialOf(object: THREE.Mesh | THREE.Line): Coloured {
  const material = object.material;
  return (Array.isArray(material) ? material[0] : material) as Coloured;
}

/** Positions, normals and colours of a geometry as it stands in its own frame, with `matrix` applied when given. */
function readGeometry(
  geometry: THREE.BufferGeometry,
  material: Coloured,
  tint: THREE.Color | null,
  matrix: THREE.Matrix4 | null,
): Omit<PlainMesh, 'id'> {
  let source = geometry;
  if (!source.getAttribute('normal')) {
    source = geometry.clone();
    source.computeVertexNormals();
  }
  const position = source.getAttribute('position') as THREE.BufferAttribute;
  const normal = source.getAttribute('normal') as THREE.BufferAttribute;
  const vertexColor = material.vertexColors ? (source.getAttribute('color') as THREE.BufferAttribute | undefined) : undefined;
  const base = material.color ?? new THREE.Color(1, 1, 1);
  const count = position.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const normalMatrix = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(position, i);
    n.fromBufferAttribute(normal, i);
    if (matrix) p.applyMatrix4(matrix);
    if (normalMatrix) n.applyMatrix3(normalMatrix);
    n.normalize();
    p.toArray(positions, i * 3);
    n.toArray(normals, i * 3);
    let r = base.r;
    let g = base.g;
    let b = base.b;
    if (vertexColor) {
      r *= vertexColor.getX(i);
      g *= vertexColor.getY(i);
      b *= vertexColor.getZ(i);
    }
    if (tint) {
      r *= tint.r;
      g *= tint.g;
      b *= tint.b;
    }
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  const index = source.getIndex();
  const indices = index ? Uint32Array.from(index.array as ArrayLike<number>) : Uint32Array.from({ length: count }, (_, i) => i);
  const mesh: Omit<PlainMesh, 'id'> = { positions, normals, colors, indices };
  if (typeof material.roughness === 'number') mesh.roughness = material.roughness;
  return material.side === THREE.DoubleSide ? bothSides(mesh) : mesh;
}

/** A two-sided mesh as one-sided triangles: every triangle again, turned round, on vertices facing the other way. */
function bothSides<T extends Omit<PlainMesh, 'id'>>(mesh: T): T {
  const count = mesh.positions.length / 3;
  const positions = new Float32Array(count * 6);
  positions.set(mesh.positions);
  positions.set(mesh.positions, count * 3);
  const normals = new Float32Array(count * 6);
  normals.set(mesh.normals);
  for (let i = 0; i < count * 3; i++) normals[count * 3 + i] = -mesh.normals[i];
  const colors = new Float32Array(count * 6);
  colors.set(mesh.colors);
  colors.set(mesh.colors, count * 3);
  const indices = new Uint32Array(mesh.indices.length * 2);
  indices.set(mesh.indices);
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const o = mesh.indices.length + i;
    indices[o] = mesh.indices[i] + count;
    indices[o + 1] = mesh.indices[i + 2] + count;
    indices[o + 2] = mesh.indices[i + 1] + count;
  }
  return { ...mesh, positions, normals, colors, indices } as T;
}

/**
 * A line as a thin solid: a four-sided prism along each segment, `widthM` across. `pairs` reads the
 * points two by two (`LineSegments`); otherwise they run one after another.
 */
function thinSolid(points: readonly THREE.Vector3[], widthM: number, color: THREE.Color, pairs = false): Omit<PlainMesh, 'id'> {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const half = widthM / 2;
  const along = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const side = new THREE.Vector3();
  for (let i = pairs ? 0 : 1; i < points.length; i += pairs ? 2 : 1) {
    const a = pairs ? points[i] : points[i - 1];
    const b = pairs ? points[i + 1] : points[i];
    if (!a || !b) continue;
    along.subVectors(b, a);
    if (along.lengthSq() < 1e-12) continue;
    along.normalize();
    u.crossVectors(along, Math.abs(along.y) < 0.95 ? THREE.Object3D.DEFAULT_UP : new THREE.Vector3(1, 0, 0)).normalize();
    v.crossVectors(u, along).normalize();
    for (let k = 0; k < 4; k++) {
      const angle = (k / 4) * Math.PI * 2;
      const next = ((k + 1) / 4) * Math.PI * 2;
      const at = (t: number) => side.copy(u).multiplyScalar(Math.cos(t)).addScaledVector(v, Math.sin(t));
      const first = positions.length / 3;
      for (const [end, t] of [[a, angle], [b, angle], [b, next], [a, next]] as const) {
        const offset = at(t).multiplyScalar(half);
        positions.push(end.x + offset.x, end.y + offset.y, end.z + offset.z);
        const facing = at((angle + next) / 2);
        normals.push(facing.x, facing.y, facing.z);
      }
      indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  }
  const count = positions.length / 3;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), colors, indices: Uint32Array.from(indices) };
}

/** Whether an object and everything above it, up to `root`, is shown. */
function shown(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) {
    if (!at.visible) return false;
    if (at === root) return true;
  }
  return true;
}

/** The rider's meshes whose vertices move with the pose, by name: `RiderFigure` gives these as shapes. */
const RESHAPED = new Set(['clothes', 'wingsuit']);

interface Part {
  object: THREE.Object3D;
  mesh: Omit<PlainMesh, 'id'>;
}

/**
 * Every mesh and line under `root`, as numbers. In place (`local` false) each is moved into the
 * root's frame and an instanced mesh keeps its geometry with one matrix for each instance; one with
 * instance colours becomes one mesh for each colour. As parts (`local` true) each keeps its own
 * frame, for a transform each pose.
 */
function partsOf(root: THREE.Object3D, local: boolean, lineWidthM: number): Part[] {
  root.updateMatrixWorld(true);
  const parts: Part[] = [];
  root.traverse((object) => {
    if ((local && RESHAPED.has(object.name)) || (!local && !shown(object, root))) return;
    if (object instanceof THREE.InstancedMesh) {
      if (local) throw new Error('A moving part cannot be instanced.');
      const material = materialOf(object);
      const groups = new Map<string, { tint: THREE.Color | null; matrices: number[] }>();
      const instance = new THREE.Matrix4();
      const tint = new THREE.Color();
      for (let i = 0; i < object.count; i++) {
        object.getMatrixAt(i, instance);
        instance.premultiply(object.matrixWorld);
        if (object.instanceColor) object.getColorAt(i, tint);
        const key = object.instanceColor ? tint.getHexString() : '';
        const group = groups.get(key) ?? { tint: object.instanceColor ? tint.clone() : null, matrices: [] };
        groups.set(key, group);
        group.matrices.push(...instance.elements);
      }
      for (const { tint: colour, matrices } of groups.values()) {
        parts.push({ object, mesh: { ...readGeometry(object.geometry, material, colour, null), instances: Float32Array.from(matrices) } });
      }
    } else if (object instanceof THREE.Mesh) {
      parts.push({ object, mesh: readGeometry(object.geometry, materialOf(object), null, local ? null : object.matrixWorld) });
    } else if (object instanceof THREE.Line) {
      const position = object.geometry.getAttribute('position') as THREE.BufferAttribute;
      const points = Array.from({ length: position.count }, (_, i) => {
        const p = new THREE.Vector3().fromBufferAttribute(position, i);
        return local ? p : p.applyMatrix4(object.matrixWorld);
      });
      const color = materialOf(object).color ?? new THREE.Color(0, 0, 0);
      parts.push({ object, mesh: { ...thinSolid(points, lineWidthM, color, object instanceof THREE.LineSegments), roughness: 0.6 } });
    }
  });
  return parts;
}

function named(parts: Part[], prefix: string): PlainMesh[] {
  return parts.map(({ object, mesh }, i) => ({ id: `${prefix}/${object.name || object.type.toLowerCase()}-${i}`, ...mesh }));
}

function fromSurface(surface: Surface, id: string): PlainMesh {
  return {
    id,
    positions: Float32Array.from(surface.positions),
    normals: Float32Array.from(surface.normals),
    colors: Float32Array.from(surface.colors),
    indices: Uint32Array.from(surface.indices),
    roughness: 0.9,
  };
}

/**
 * What stands still on the ride, apart from the ground and the trees: the houses, the lifts (towers,
 * stations and ropes; what moves along them is `LiftCarriers`), the marker poles, bunting and park rails along the runs, the signs, racks and the like about the stations, and
 * the shaped snow of the jumps and moguls. In the hill's frame.
 */
export function rideScenery(hill: Hill, world: Pick<RideWorld, 'shapes' | 'lifts' | 'trees'>): PlainMesh[] {
  const meshes: PlainMesh[] = [
    ...named(partsOf(createHouses(houseFootprints(hill), hill.land), false, CABLE_M), 'houses'),
    ...named(partsOf(createLifts(hill, world.lifts, undefined, HAUL_ROPE_M), false, CABLE_M), 'lifts'),
    ...named(partsOf(createRunFurniture(hill), false, CABLE_M), 'runs'),
    ...named(partsOf(createFurniture(hill, world), false, CABLE_M), 'furniture'),
  ];
  shapedSnow(hill.terrain, world.shapes).forEach((surface, i) => {
    if (surface.indices.length) meshes.push(fromSurface(surface, `shaped-snow/${i}`));
  });
  return meshes.filter((mesh) => mesh.indices.length > 0 && (!mesh.instances || mesh.instances.length > 0));
}

/**
 * A line to follow (as `RideRenderer.setRoute` is given it, already lifted clear of the snow) as a
 * thin solid in the route's violet, drawn without light. Null for no line.
 */
export function routeMesh(line: readonly Point3[] | null, widthM = 0.22): PlainMesh | null {
  if (!line || line.length < 2) return null;
  const points = line.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  return { id: 'route', ...thinSolid(points, widthM, new THREE.Color(ROUTE_COLOR)), unlit: true };
}

type ClothMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

/**
 * The rider as numbers: the figure's parts once, as meshes in their own frames (`parts`), and for
 * each pose one matrix for each part (`transforms`) into the hill's frame. The figure is the ride's
 * own (`rider.ts`) and is posed by the same code. A part not shown (the board on skis, the wing on the
 * ground, the suit unworn, everything when the rider is hidden) has a matrix of zeros.
 *
 * The clothes and the wingsuit's cloth change shape each pose: they are the last two parts, declared
 * `reshaped`, and `shapes` gives their vertices for the pose. For an engine that cannot reshape a mesh
 * the clothes are there a second time, cut into stiff pieces that each go with a bone: with
 * `transforms(out, false)` the pieces are shown instead, and neither reshaped part.
 */
export class RiderFigure {
  readonly parts: readonly PlainMesh[];
  private readonly rider = new Rider();
  private readonly objects: THREE.Object3D[];
  private readonly pieces: Piece[];
  private readonly cloths: ClothMesh[];
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private visible = true;

  constructor() {
    const parts = partsOf(this.rider.group, true, CORD_M);
    this.objects = parts.map((part) => part.object);
    this.pieces = piecesOf(clothes());
    const { body } = this.rider.figure;
    this.cloths = [body, this.rider.group.getObjectByName('wingsuit') as ClothMesh];
    const { roughness } = body.material;
    this.parts = [
      ...parts.map(({ object, mesh }, i) => ({ id: `rider/${String(i).padStart(2, '0')}-${object.name || 'part'}`, ...mesh })),
      ...this.pieces.map(({ bone, ...mesh }) => ({ id: `rider/piece-${bone}`, ...mesh, roughness })),
      ...this.cloths.map((cloth) => ({
        id: `rider/${cloth.name}`,
        ...faced(readGeometry(cloth.geometry, cloth.material, null, null)),
        reshaped: true as const,
      })),
    ];
  }

  /** The new vertices of each reshaped part for the pose, in the part's own frame; none for one not shown. */
  shapes(): Array<{ id: string; positions: Float32Array; normals: Float32Array }> {
    if (!this.visible) return [];
    return this.cloths.filter((cloth) => shown(cloth, this.rider.group)).map((cloth) => {
      const positions = cloth.geometry.getAttribute('position').array as Float32Array;
      const normals = cloth.geometry.getAttribute('normal').array as Float32Array;
      const shape = cloth.material.side === THREE.DoubleSide
        ? { positions: twice(positions, 1), normals: twice(normals, -1) }
        : { positions: positions.slice(), normals: normals.slice() };
      return { id: `rider/${cloth.name}`, ...faced(shape) };
    });
  }

  get gear(): Gear {
    return this.rider.currentGear;
  }

  setGear(gear: Gear): void {
    this.rider.setGear(gear);
  }

  /** Hides the whole figure (first person) or shows it again. */
  show(visible: boolean): void {
    this.visible = visible;
  }

  /** As `RideRenderer.poseRider`: at once when `dt` is 0, eased towards the pose otherwise. */
  pose(pose: RiderPose, dt: number): void {
    const { x, y, z } = pose.normal;
    this.rider.update({ ...pose, normal: this.normal.set(x, y, z) }, dt);
  }

  /**
   * Sixteen numbers for each part, in the order of `parts`, written into `out` when given. `reshapes`:
   * whether whoever draws them takes `shapes`; if not, the clothes come in stiff pieces.
   */
  transforms(out = new Float32Array(this.parts.length * 16), reshapes = true): Float32Array {
    const { group, figure } = this.rider;
    group.updateMatrixWorld(true);
    out.fill(0);
    if (!this.visible) return out;
    const put = (part: number, { elements }: THREE.Matrix4) => out.set(elements, part * 16);
    this.objects.forEach((object, i) => shown(object, group) && put(i, object.matrixWorld));
    const first = this.objects.length;
    if (reshapes) this.cloths.forEach((cloth, i) => shown(cloth, group) && put(first + this.pieces.length + i, cloth.matrixWorld));
    else {
      const move = new THREE.Matrix4();
      this.pieces.forEach(({ bone }, i) => put(first + i, figure.moveOf(bone, move).premultiply(figure.body.matrixWorld)));
    }
    return out;
  }
}

/**
 * What moves along the lifts, as numbers for an engine: a few chairs, cabins and bars of each model (`parts`), put each
 * frame on those nearest the eye (`transforms`), and those the rider is on. One not in use has a matrix of zeros.
 */
export class LiftCarriers {
  readonly parts: PlainMesh[] = [];
  private readonly pools: { first: number; size: number; lines: { line: LiftLine; index: number }[] }[] = [];
  /** The first part of what carries a rider on each lift. */
  private readonly ridden: (number | undefined)[] = [];
  private readonly at = {} as Carrier;

  /** `most`: how many of one model are drawn at once; 48 cost SmartImposter nothing that could be measured (17 December 2026). */
  constructor(private readonly lifts: readonly LiftLine[], most = 40) {
    const material = painted(0.55);
    const add = (id: string, geometry: THREE.BufferGeometry, times = 1) => {
      const first = this.parts.length;
      const mesh = readGeometry(geometry, material, null, null);
      for (let i = 0; i < times; i++) this.parts.push({ id: `lift/${id}-${i}`, ...mesh });
      return first;
    };
    const pools = new Map<string, (typeof this.pools)[number] & { ridden?: number }>();
    lifts.forEach((line, index) => {
      if (line.carriers === 0) return;
      const { key, near } = modelOf(line, index);
      let pool = pools.get(key);
      if (!pool) {
        const total = lifts.reduce((sum, other, i) => sum + (other.carriers && modelOf(other, i).key === key ? other.carriers : 0), 0);
        const size = Math.min(most, total);
        pool = { first: add(key, near(), size), size, lines: [] };
        if (line.kind !== 'gondola') pool.ridden = riddenModels(line).map((geometry, i) => add(`${key}-ridden-${i}`, geometry))[0];
        pools.set(key, pool);
        this.pools.push(pool);
      }
      pool.lines.push({ line, index });
      this.ridden[index] = pool.ridden;
    });
  }

  /** Sixteen numbers for each part, in the order of `parts`, into the hill's frame. */
  transforms(view: RideViewpoint, out = new Float32Array(this.parts.length * 16)): Float32Array {
    out.fill(0);
    const { eye, target, seat, clock = 0 } = view;
    const [ax, ay, az] = [target.x - eye.x, target.y - eye.y, target.z - eye.z];
    for (const { first, size, lines } of this.pools) {
      const found: { away: number; line: LiftLine; i: number }[] = [];
      for (const { line, index } of lines) {
        for (let i = 0; i < line.carriers; i++) {
          if (seat?.carrier === i && seat.lift === index && seat.kind !== 'cabin') continue;
          const c = line.carrier(i, clock, this.at);
          const [x, y, z] = [c.x - eye.x, c.y - eye.y, c.z - eye.z];
          const away = Math.hypot(x, y, z);
          // Those behind the eye only while near enough to throw a shadow into view.
          found.push({ away: x * ax + y * ay + z * az < 0 && away > 25 ? away * 8 : away, line, i });
        }
      }
      found.sort((a, b) => a.away - b.away);
      found.slice(0, size).forEach(({ line, i }, n) => hang(line.carrier(i, clock, this.at), out, (first + n) * 16));
    }
    if (seat && seat.carrier >= 0 && seat.kind !== 'cabin') {
      const first = this.ridden[seat.lift]!;
      riddenFrames(this.lifts[seat.lift], view, this.at).forEach(({ elements }, i) => out.set(elements, (first + i) * 16));
    }
    return out;
  }
}

/** Both sides of a cloth's numbers: the front, then the back, turned over by `sign`. */
function twice(values: Float32Array, sign: 1 | -1): Float32Array {
  const out = new Float32Array(values.length * 2);
  out.set(values);
  for (let i = 0; i < values.length; i++) out[values.length + i] = values[i] * sign;
  return out;
}

/** A cloth not yet posed lies folded at the rider's feet, with no way round of its own: face it up. */
function faced<T extends { normals: Float32Array }>(mesh: T): T {
  for (let i = 0; i < mesh.normals.length; i += 3)
    if (!mesh.normals[i] && !mesh.normals[i + 1] && !mesh.normals[i + 2]) mesh.normals[i + 1] = 1;
  return mesh;
}
