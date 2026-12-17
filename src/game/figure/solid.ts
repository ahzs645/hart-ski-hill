/** A hard thing put together from simple solids, its colours on its vertices. */

import * as THREE from 'three';
import { rgb, type Cloth, type Rgb } from './palette';
import { meshField, type Field, type P3 } from './sdf';

export type Paint = Cloth | ((x: number, y: number, z: number) => Rgb);

export class Solid {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];
  private readonly matrix = new THREE.Matrix4();

  /** Where the next solids are put, in the thing's own frame. */
  at(x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0): this {
    this.matrix.makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')).setPosition(x, y, z);
    return this;
  }

  add(geometry: THREE.BufferGeometry, paint: Paint): this {
    const p = geometry.getAttribute('position');
    const n = geometry.getAttribute('normal');
    const index = geometry.getIndex();
    const first = this.positions.length / 3;
    const turn = new THREE.Matrix3().getNormalMatrix(this.matrix);
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      this.colors.push(...(typeof paint === 'string' ? rgb(paint) : paint(v.x, v.y, v.z)));
      this.positions.push(...v.applyMatrix4(this.matrix).toArray());
      this.normals.push(...v.fromBufferAttribute(n, i).applyMatrix3(turn).normalize().toArray());
    }
    const count = index ? index.count : p.count;
    for (let i = 0; i < count; i++) this.indices.push(first + (index ? index.getX(i) : i));
    return this;
  }

  field(f: Field, lo: P3, hi: P3, cell: number, paint: Paint): this {
    const { positions, normals, indices } = meshField(f, lo, hi, cell);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setIndex(indices);
    return this.add(g, paint);
  }

  /** A box with its edges cut off, so they catch the light. */
  box(w: number, h: number, d: number, paint: Paint, cut = Math.min(w, h, d) * 0.22): this {
    return this.add(cutBox(w, h, d, cut), paint);
  }

  /** A band along a path: `width` along `across` at each point, `thick` out from it. */
  band(path: readonly THREE.Vector3[], across: THREE.Vector3, width: number, thick: number, paint: Paint): this {
    const rings = path.map((p, i) => {
      const way = path[Math.min(i + 1, path.length - 1)].clone().sub(path[Math.max(i - 1, 0)]).normalize();
      const side = across.clone().addScaledVector(way, -across.dot(way)).normalize();
      const up = new THREE.Vector3().crossVectors(way, side);
      return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) =>
        p.clone().addScaledVector(side, (a * width) / 2).addScaledVector(up, (b * thick) / 2));
    });
    return this.add(flat(sweep(rings)), paint);
  }

  /** A round bar along a path. */
  bar(path: readonly THREE.Vector3[], radius: number | ((t: number) => number), paint: Paint, sides = 7): this {
    const rings = path.map((p, i) => {
      const way = path[Math.min(i + 1, path.length - 1)].clone().sub(path[Math.max(i - 1, 0)]).normalize();
      const side = new THREE.Vector3().crossVectors(way, Math.abs(way.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
      const up = new THREE.Vector3().crossVectors(way, side);
      const r = typeof radius === 'number' ? radius : radius(i / (path.length - 1));
      return Array.from({ length: sides }, (_, k) => {
        const a = (k / sides) * Math.PI * 2;
        return p.clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r);
      });
    });
    return this.add(sweep(rings), paint);
  }

  done(name: string, roughness: number, metalness = 0): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setIndex(this.indices);
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness }));
    mesh.name = name;
    return mesh;
  }
}

/** Rings of points joined into a closed solid, capped at both ends, facing out whichever way they were laid. */
export function sweep(rings: readonly (readonly THREE.Vector3[])[]): THREE.BufferGeometry {
  const m = rings[0].length;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const ring of rings) for (const p of ring) positions.push(p.x, p.y, p.z);
  for (let r = 0; r + 1 < rings.length; r++)
    for (let k = 0; k < m; k++) {
      const a = r * m + k;
      const b = r * m + ((k + 1) % m);
      indices.push(a, b, b + m, a, b + m, a + m);
    }
  const cap = (r: number, flip: boolean) => {
    const first = positions.length / 3;
    const c = rings[r].reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(m);
    positions.push(c.x, c.y, c.z);
    for (const p of rings[r]) positions.push(p.x, p.y, p.z);
    for (let k = 0; k < m; k++) {
      const a = first + 1 + k;
      const b = first + 1 + ((k + 1) % m);
      indices.push(first, flip ? b : a, flip ? a : b);
    }
  };
  cap(0, true);
  cap(rings.length - 1, false);
  let volume = 0;
  const at = (i: number) => new THREE.Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
  for (let t = 0; t < indices.length; t += 3)
    volume += at(indices[t]).dot(at(indices[t + 1]).cross(at(indices[t + 2])));
  if (volume < 0) for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** The same solid with every face lit on its own. */
export function flat(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.toNonIndexed();
  out.computeVertexNormals();
  return out;
}

function cutBox(w: number, h: number, d: number, cut: number): THREE.BufferGeometry {
  const ring = (z: number, inset: number) => {
    const x = w / 2 - inset;
    const y = h / 2 - inset;
    const c = cut;
    return [[-x + c, -y], [x - c, -y], [x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c]].map(
      ([px, py]) => new THREE.Vector3(px, py, z),
    );
  };
  return flat(sweep([ring(-d / 2, cut), ring(-d / 2 + cut, 0), ring(d / 2 - cut, 0), ring(d / 2, cut)]));
}
