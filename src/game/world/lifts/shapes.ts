/**
 * Plain solids put together into one mesh, a colour on each vertex: what the lifts and the hill's
 * furniture are built from. Every solid is closed and faces out, so nothing has to be drawn from
 * both sides. Each is laid in a frame set by `from`: `y` up, `z` the way the thing faces, `x` to its left.
 */

import * as THREE from 'three';

export type Rgb = readonly [number, number, number];
export type P3 = readonly [number, number, number];

/** An sRGB colour as the linear numbers a vertex holds. */
export function paint(hex: string): Rgb {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

export const STEEL = paint('#8b949e');
export const DARK = paint('#2b3036');
export const CONCRETE = paint('#9b9a98');
export const SNOW = paint('#eef2fb');
export const TIMBER = paint('#8a6548');
export const GLASS = paint('#587084');
export const PALE = paint('#dde2e7');
export const RED = paint('#c0432f');
export const ORANGE = paint('#e8702a');
export const CREAM = paint('#f2ead8');

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: P3): P3 => {
  const n = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
/** Two directions square to `way` and to each other. */
function squareTo(way: P3): [P3, P3] {
  const u = unit(cross(Math.abs(way[1]) < 0.95 ? [0, 1, 0] : [0, 0, 1], way));
  return [u, cross(way, u)];
}

export class Shapes {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];
  private o: P3 = [0, 0, 0];
  private x: P3 = [1, 0, 0];
  private y: P3 = [0, 1, 0];
  private z: P3 = [0, 0, 1];

  /** Lays what follows about a place, facing `heading` (0 is +z, a quarter turn +x) and tilted to climb by `pitch` radians. */
  from(x: number, y: number, z: number, heading = 0, pitch = 0): this {
    this.o = [x, y, z];
    const [s, c] = [Math.sin(heading), Math.cos(heading)];
    this.x = [c, 0, -s];
    this.z = [s * Math.cos(pitch), Math.sin(pitch), c * Math.cos(pitch)];
    this.y = cross(this.z, this.x);
    return this;
  }

  private turn(p: P3): P3 {
    const { x, y, z } = this;
    return [p[0] * x[0] + p[1] * y[0] + p[2] * z[0], p[0] * x[1] + p[1] * y[1] + p[2] * z[1], p[0] * x[2] + p[1] * y[2] + p[2] * z[2]];
  }

  private vertex(p: P3, n: P3, c: Rgb): number {
    const q = this.turn(p);
    const { o } = this;
    this.positions.push(q[0] + o[0], q[1] + o[1], q[2] + o[2]);
    this.normals.push(...this.turn(n));
    this.colors.push(c[0], c[1], c[2]);
    return this.positions.length / 3 - 1;
  }

  /** A flat face through its corners, anticlockwise from the side it faces. */
  face(corners: readonly P3[], colour: Rgb): this {
    const n = unit(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])));
    const first = this.positions.length / 3;
    for (const p of corners) this.vertex(p, n, colour);
    for (let i = 2; i < corners.length; i++) this.indices.push(first, first + i - 1, first + i);
    return this;
  }

  /** A box about its middle: `w` across, `h` up, `d` along. */
  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, colour: Rgb, top = colour): this {
    return this.block([cx, cy, cz], [w / 2, 0, 0], [0, h / 2, 0], [0, 0, d / 2], colour, top);
  }

  /** A square bar from `a` to `b`, `w` wide and `h` deep. */
  beam(a: P3, b: P3, w: number, h: number, colour: Rgb): this {
    const half = sub(b, a).map((v) => v / 2) as unknown as P3;
    const [u, v] = squareTo(unit(half));
    const scaled = (p: P3, k: number): P3 => [p[0] * k, p[1] * k, p[2] * k];
    return this.block([a[0] + half[0], a[1] + half[1], a[2] + half[2]], scaled(u, w / 2), scaled(v, h / 2), half, colour, colour);
  }

  private block(m: P3, u: P3, v: P3, w: P3, colour: Rgb, top: Rgb): this {
    const at = (i: number, j: number, k: number): P3 => [
      m[0] + u[0] * i + v[0] * j + w[0] * k, m[1] + u[1] * i + v[1] * j + w[1] * k, m[2] + u[2] * i + v[2] * j + w[2] * k,
    ];
    this.face([at(1, -1, -1), at(1, 1, -1), at(1, 1, 1), at(1, -1, 1)], colour);
    this.face([at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1), at(-1, -1, -1)], colour);
    this.face([at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1)], top);
    this.face([at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1)], colour);
    this.face([at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1)], colour);
    return this.face([at(1, -1, -1), at(-1, -1, -1), at(-1, 1, -1), at(1, 1, -1)], colour);
  }

  /** A round bar through some points, capped, its radius the same or one for each point. */
  tube(path: readonly P3[], radius: number | readonly number[], colour: Rgb, sides = 8): this {
    const rings: number[] = [];
    const last = path.length - 1;
    path.forEach((p, i) => {
      const way = unit(sub(path[Math.min(i + 1, last)], path[Math.max(i - 1, 0)]));
      const [u, v] = squareTo(way);
      const r = typeof radius === 'number' ? radius : radius[i];
      rings.push(this.positions.length / 3);
      for (let k = 0; k < sides; k++) {
        const [c, s] = [Math.cos((k / sides) * Math.PI * 2), Math.sin((k / sides) * Math.PI * 2)];
        const n: P3 = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s];
        this.vertex([p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r], n, colour);
      }
      if (i !== 0 && i !== last) return;
      const out: P3 = i === 0 ? [-way[0], -way[1], -way[2]] : way;
      const first = this.positions.length / 3;
      for (let k = 0; k < sides; k++) {
        const [c, s] = [Math.cos((k / sides) * Math.PI * 2) * r, Math.sin((k / sides) * Math.PI * 2) * r];
        this.vertex([p[0] + u[0] * c + v[0] * s, p[1] + u[1] * c + v[1] * s, p[2] + u[2] * c + v[2] * s], out, colour);
      }
      for (let k = 2; k < sides; k++) this.indices.push(first, ...(i === 0 ? [first + k, first + k - 1] : [first + k - 1, first + k]));
    });
    for (let i = 0; i < last; i++)
      for (let k = 0; k < sides; k++) {
        const [a, b] = [rings[i] + k, rings[i] + ((k + 1) % sides)];
        const [c, d] = [rings[i + 1] + k, rings[i + 1] + ((k + 1) % sides)];
        this.indices.push(a, b, d, a, d, c);
      }
    return this;
  }

  /** A wheel standing across the way, its axle along `x`. */
  wheel(cx: number, cy: number, cz: number, radius: number, width: number, colour: Rgb, sides = 10): this {
    return this.tube([[cx - width / 2, cy, cz], [cx + width / 2, cy, cz]], radius, colour, sides);
  }

  /** An upright solid over an outline of (x, z) points, whichever way round they run. */
  slab(outline: readonly (readonly [number, number])[], low: number, high: number, side: Rgb, top = side): this {
    let area = 0;
    outline.forEach(([x, z], i) => {
      const [x2, z2] = outline[(i + 1) % outline.length];
      area += x * z2 - x2 * z;
    });
    // Anticlockwise from above is clockwise in (x, z), as z points at the viewer's feet.
    const ring = area < 0 ? outline : [...outline].reverse();
    ring.forEach(([x, z], i) => {
      const [x2, z2] = ring[(i + 1) % ring.length];
      this.face([[x, low, z], [x2, low, z2], [x2, high, z2], [x, high, z]], side);
    });
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), [])) {
      const up = [a, b, c].map((i): P3 => [ring[i][0], high, ring[i][1]]);
      const down = [a, b, c].map((i): P3 => [ring[i][0], low, ring[i][1]]);
      const facing = cross(sub(up[1], up[0]), sub(up[2], up[0]))[1] > 0;
      this.face(facing ? up : [up[2], up[1], up[0]], top);
      this.face(facing ? [down[2], down[1], down[0]] : down, side);
    }
    return this;
  }

  /**
   * A solid through outlines of the same number of points, one after another, every face flat and both ends closed.
   * Each outline runs anticlockwise seen from the end it starts at. `colour` is asked for each side of each stretch.
   */
  loft(rings: readonly (readonly P3[])[], colour: (stretch: number, side: number) => Rgb, ends = colour(0, 0), closed: readonly [boolean, boolean] = [true, true]): this {
    const n = rings[0].length;
    for (let i = 0; i + 1 < rings.length; i++)
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        this.face([rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]], colour(i, k));
      }
    if (closed[0]) this.face(rings[0], ends);
    if (closed[1]) this.face([...rings[rings.length - 1]].reverse(), ends);
    return this;
  }

  /** A pitched roof with a thick layer of snow: `w` across, `d` along its ridge, its eaves at `y`. */
  roof(cx: number, y: number, cz: number, w: number, d: number, rise: number, under: Rgb): this {
    for (const [low, thick, inset, colour] of [[y, 0.1, 0, under], [y + 0.1, 0.24, 0.06, SNOW]] as const) {
      const [a, b] = [w / 2 - inset, d / 2 - inset];
      const ring = (z: number): P3[] => [
        [cx + a, low, z], [cx + a, low + thick, z], [cx, low + thick + rise, z], [cx - a, low + thick, z], [cx - a, low, z], [cx, low + rise, z],
      ];
      for (const s of [0, 1, 2, 3, 4, 5]) {
        const [p, q] = [ring(cz - b), ring(cz + b)];
        const t = (s + 1) % 6;
        this.face([p[s], p[t], q[t], q[s]], colour);
      }
      for (const [z, flip] of [[cz + b, false], [cz - b, true]] as const) {
        const r = ring(z);
        for (const half of [[r[0], r[1], r[2], r[5]], [r[5], r[2], r[3], r[4]]]) this.face(flip ? [...half].reverse() : half, colour);
      }
    }
    return this;
  }

  get empty(): boolean {
    return this.indices.length === 0;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setIndex(this.indices);
    return g;
  }

  mesh(name: string, material: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(this.geometry(), material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = name;
    return mesh;
  }
}

export const painted = (roughness = 0.75) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness });
