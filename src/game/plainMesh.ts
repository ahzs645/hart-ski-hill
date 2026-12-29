/** Meshes read out of three.js as numbers, for a renderer that is not three.js and for figures baked into one mesh. */

import * as THREE from 'three';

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

export type Coloured = THREE.Material & { color?: THREE.Color; roughness?: number; vertexColors?: boolean };

function materialOf(object: THREE.Mesh | THREE.Line): Coloured {
  const material = object.material;
  return (Array.isArray(material) ? material[0] : material) as Coloured;
}

/** Positions, normals and colours of a geometry as it stands in its own frame, with `matrix` applied when given. */
export function readGeometry(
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
export function thinSolid(points: readonly THREE.Vector3[], widthM: number, color: THREE.Color, pairs = false): Omit<PlainMesh, 'id'> {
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
export function shown(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) {
    if (!at.visible) return false;
    if (at === root) return true;
  }
  return true;
}

/** The rider's meshes whose vertices move with the pose, by name: `RiderFigure` gives these as shapes. */
const RESHAPED = new Set(['clothes', 'wingsuit']);

export interface Part {
  object: THREE.Object3D;
  mesh: Omit<PlainMesh, 'id'>;
}

/**
 * Every mesh and line under `root`, as numbers. In place (`local` false) each is moved into the
 * root's frame and an instanced mesh keeps its geometry with one matrix for each instance; one with
 * instance colours becomes one mesh for each colour. As parts (`local` true) each keeps its own
 * frame, for a transform each pose.
 */
export function partsOf(root: THREE.Object3D, local: boolean, lineWidthM: number): Part[] {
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
