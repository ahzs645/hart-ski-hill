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
import { Rider, type Gear } from './rider';
import type { Point3, RiderPose, RideWorld } from './rideRenderer';
import { shapedSnow, type Surface } from './world/ground';
import { createHouses, createLifts, createRunFurniture, houseFootprints } from './world/village';

export { clearTrees } from './world/forest';
export { SprayPuffs, SPRAY_PUFFS } from './world/sprayPuffs';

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
  /** Its vertices move each pose (the wingsuit's cloth): new positions come from `RiderFigure.shapes`. */
  reshaped?: true;
  /** 0 to 1. */
  roughness?: number;
}

/** How thick a line is drawn as a solid, metres across. */
const CABLE_M = 0.05;
const CORD_M = 0.012;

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
    if (object.name === 'wingsuit' || (!local && !shown(object, root))) return;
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
 * What stands still on the ride, apart from the ground and the trees: the houses, the lifts (masts,
 * arms, bars, wheels, huts and cables), the marker poles, bunting and park rails along the runs, and
 * the shaped snow of the jumps and moguls. In the hill's frame.
 */
export function rideScenery(hill: Hill, world: Pick<RideWorld, 'shapes'>): PlainMesh[] {
  const meshes: PlainMesh[] = [
    ...named(partsOf(createHouses(houseFootprints(hill), hill.land), false, CABLE_M), 'houses'),
    ...named(partsOf(createLifts(hill), false, CABLE_M), 'lifts'),
    ...named(partsOf(createRunFurniture(hill), false, CABLE_M), 'runs'),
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

/**
 * The rider as numbers: the figure's parts once, as meshes in their own frames (`parts`), and for
 * each pose one matrix for each part (`transforms`) into the hill's frame. The figure is the ride's
 * own (`rider.ts`) and is posed by the same code. The wingsuit's cloth changes shape each pose: it is
 * the last part, declared `reshaped` (both sides, eighteen vertices), and `shapes` gives its vertices
 * for the pose. A part not shown (the board on skis, the wing on the ground, the suit unworn,
 * everything when the rider is hidden) has a matrix of zeros.
 */
export class RiderFigure {
  readonly parts: readonly PlainMesh[];
  private readonly rider = new Rider();
  private readonly objects: THREE.Object3D[];
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private visible = true;
  private readonly suit: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

  constructor() {
    const parts = partsOf(this.rider.group, true, CORD_M);
    this.suit = this.rider.group.getObjectByName('wingsuit') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    this.objects = [...parts.map((part) => part.object), this.suit];
    const count = (this.suit.geometry.getAttribute('position') as THREE.BufferAttribute).count;
    const colors = new Float32Array(count * 6);
    for (let i = 0; i < count * 2; i++) this.suit.material.color.toArray(colors, i * 3);
    const indices = new Uint32Array(count * 2);
    for (let i = 0; i < count; i += 3) indices.set([i, i + 1, i + 2, count + i, count + i + 2, count + i + 1], i * 2);
    const cloth: PlainMesh = {
      id: 'rider/wingsuit',
      ...this.suitShape(),
      colors,
      indices,
      reshaped: true,
      roughness: this.suit.material.roughness,
    };
    this.parts = [...parts.map(({ mesh }, i) => ({ id: `rider/${String(i).padStart(2, '0')}`, ...mesh })), cloth];
  }

  /** The cloth's vertices as posed, both sides: the front, then the back facing the other way. */
  private suitShape(): { positions: Float32Array; normals: Float32Array } {
    const position = this.suit.geometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = this.suit.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const count = position.count;
    const positions = new Float32Array(count * 6);
    const normals = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 3; k++) {
        const p = position.getComponent(i, k);
        positions[i * 3 + k] = p;
        positions[(count + i) * 3 + k] = p;
        const n = normal ? normal.getComponent(i, k) : k === 1 ? 1 : 0;
        const unit = Number.isFinite(n) ? n : 0;
        normals[i * 3 + k] = unit;
        normals[(count + i) * 3 + k] = -unit;
      }
      // A cloth not yet posed lies folded at the rider's feet: face it up.
      if (normals[i * 3] === 0 && normals[i * 3 + 1] === 0 && normals[i * 3 + 2] === 0) {
        normals[i * 3 + 1] = 1;
        normals[(count + i) * 3 + 1] = -1;
      }
    }
    return { positions, normals };
  }

  /** The new vertices of each reshaped part for the pose, in the part's own frame; none while the suit is not worn. */
  shapes(): Array<{ id: string; positions: Float32Array; normals: Float32Array }> {
    if (!this.visible || !shown(this.suit, this.rider.group)) return [];
    return [{ id: 'rider/wingsuit', ...this.suitShape() }];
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

  /** Sixteen numbers for each part, in the order of `parts`, written into `out` when given. */
  transforms(out = new Float32Array(this.parts.length * 16)): Float32Array {
    const root = this.rider.group;
    root.updateMatrixWorld(true);
    this.objects.forEach((object, i) => {
      if (this.visible && shown(object, root)) out.set(object.matrixWorld.elements, i * 16);
      else out.fill(0, i * 16, i * 16 + 16);
    });
    return out;
  }
}
