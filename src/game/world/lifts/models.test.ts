import { describe, expect, it } from 'vitest';
import type { BufferGeometry } from 'three';
import { LiftLine } from './liftLine';
import { cabin, chair, farChair, riddenBar, riddenChair, safetyBar, towBar } from './models';
import { Shapes } from './shapes';
import { buildCarpet, buildTerminals } from './terminals';
import { buildTower } from './towers';

/** Six times the room inside a closed surface, which comes out negative for one turned inside out. */
function room(geometry: BufferGeometry): number {
  const p = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  let sum = 0;
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [p.getX(index.getX(i + k)), p.getY(index.getX(i + k)), p.getZ(index.getX(i + k))]);
    sum += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return sum;
}

describe('a lift’s own parts', () => {
  const flat = { groundAt: () => 0, byRun: () => true };
  const lift = (aerialway: string, long: number) => new LiftLine({ id: 'a', name: 'A', aerialway, line: [{ x: 0, z: 0 }, { x: 0, z: -long }] }, flat);
  const built = (build: (m: Shapes) => void) => {
    const m = new Shapes();
    build(m);
    return room(m.geometry());
  };

  it('faces outwards: the belt, the towers and the stations', () => {
    expect(built((m) => buildCarpet(m, lift('magic_carpet', 90)))).toBeGreaterThan(0);
    for (const kind of ['chair_lift', 'gondola', 't-bar']) {
      const line = lift(kind, 900);
      expect(built((m) => buildTower(m, line, line.towers[2], 3)), kind).toBeGreaterThan(0);
      expect(built((m) => buildTerminals(m, [line], () => true)), kind).toBeGreaterThan(0);
    }
  });
});

describe('what hangs from the ropes', () => {
  const { drum, cord, tee } = riddenBar();
  const all: Record<string, BufferGeometry> = {
    chair: chair(4), riddenChair: riddenChair(4), safetyBar: safetyBar(4), farChair: farChair(4),
    cabin: cabin(0), farCabin: cabin(1, true), towBar: towBar(), drum, cord, tee,
  };

  it('faces outwards, in few enough triangles', () => {
    for (const [name, geometry] of Object.entries(all)) {
      expect(room(geometry), name).toBeGreaterThan(0);
      expect(geometry.getIndex()!.count / 3, name).toBeLessThan(name.startsWith('far') ? 120 : 1100);
    }
  });

  it('hangs under the rope and passes the towers’ wheels on its left', () => {
    for (const geometry of [all.chair, all.cabin, all.towBar]) {
      const p = geometry.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        expect(p.getY(i)).toBeLessThan(0.12);
        // The wheels and their beams reach 0.6 m below the rope on the tower's side.
        if (p.getY(i) < -0.12 && p.getY(i) > -0.7) expect(p.getX(i)).toBeLessThan(0.14);
      }
    }
  });
});
