import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SNOW, Shapes, STEEL, type P3 } from './shapes';

/** The volume its faces close in, which is positive only when they face out, and how far from flat its normals are. */
function measure(shapes: Shapes): { volume: number; facing: number } {
  const g = shapes.geometry();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const index = g.getIndex()!;
  let volume = 0;
  let facing = Infinity;
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p as THREE.BufferAttribute, index.getX(i));
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
    volume += a.dot(b.clone().cross(c)) / 6;
    const face = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (const k of [0, 1, 2]) facing = Math.min(facing, face.dot(new THREE.Vector3().fromBufferAttribute(n as THREE.BufferAttribute, index.getX(i + k))));
  }
  return { volume, facing };
}

describe('the solids things are built from', () => {
  const ring = (z: number, r: number): P3[] => [[-r, -r, z], [-r, r, z], [r, r, z], [r, -r, z]];
  it.each<[string, (s: Shapes) => Shapes, number]>([
    ['box', (s) => s.box(1, 2, 3, 2, 3, 4, STEEL), 24],
    ['beam', (s) => s.beam([0, 0, 0], [3, 4, 0], 0.5, 0.4, STEEL), 1],
    ['beam straight up', (s) => s.beam([1, 0, 0], [1, 5, 0], 1, 1, STEEL), 5],
    ['tube', (s) => s.tube([[0, 0, 0], [0, 10, 0]], 1, STEEL, 48), 240 * Math.sin(Math.PI / 24)],
    ['wheel', (s) => s.wheel(5, 1, 0, 1, 2, STEEL, 48), 48 * Math.sin(Math.PI / 24)],
    ['slab', (s) => s.slab([[0, 0], [4, 0], [4, 3], [2, 1], [0, 3]], 1, 2, STEEL), 8],
    ['slab the other way round', (s) => s.slab([[0, 3], [2, 1], [4, 3], [4, 0], [0, 0]], 1, 2, STEEL), 8],
    ['loft', (s) => s.loft([ring(0, 1), ring(5, 1)], () => STEEL), 20],
    ['roof', (s) => s.roof(0, 3, 0, 4, 6, 1, SNOW), 4 * 6 * 0.1 + 3.88 * 5.88 * 0.24],
  ])('a %s is closed and faces out, wherever it is laid', (_name, build, volume) => {
    for (const shapes of [build(new Shapes()), build(new Shapes().from(10, -4, 7, 1.1, 0.3))]) {
      const got = measure(shapes);
      expect(got.volume).toBeCloseTo(volume, 1);
      expect(got.facing).toBeGreaterThan(0.95);
    }
  });

  it('lays z the way it faces and x to the left', () => {
    const p = new Shapes().from(0, 0, 0, Math.PI / 2).face([[0, 0, 1], [1, 0, 0], [0, 1, 0]], STEEL).geometry().getAttribute('position');
    // Facing +x (east), the left is north, -z.
    expect([p.getX(0), p.getZ(0)].map((v) => Math.round(v))).toEqual([1, 0]);
    expect(Math.round(p.getZ(1))).toBe(-1);
  });
});
