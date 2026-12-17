/** The parts that let the ride carry a hill of any size: the run field's windows, the ground's tiles, the tree index. */
import { describe, expect, it } from 'vitest';
import { loadHart } from '../../hill/hart.fixture';
import { distanceToPath } from './village';
import { LineReach } from './forest';
import { tileLines, tileStep, TILE_DETAIL } from './ground';
import { buildRunField, FIELD_RECENTRE_M, FIELD_WINDOW_M, groomedLines, RunFields, surfaceIn } from './runField';

const lines = [
  { line: [{ x: 100, z: 0 }, { x: 140, z: 900 }, { x: 600, z: 1900 }], halfWidthM: 7, firm: 0.4 },
  { line: [{ x: 1500, z: 100 }, { x: 900, z: 1200 }], halfWidthM: 5.5, firm: 0.75 },
];

describe('run field windows', () => {
  const whole = buildRunField(lines, 2000, 2000);

  it('give the same snow as a field of the whole hill', () => {
    const fields = new RunFields(lines, 2000, 2000, { x: 300, z: 1000 });
    expect(fields.whole).toBe(false);
    for (let k = 0; k < 400; k++) {
      const x = 0 + ((k * 37) % 600);
      const z = 700 + ((k * 53) % 600);
      expect(fields.surfaceAt(x, z)).toEqual(surfaceIn(whole, x, z));
    }
  });

  it('are one field for a hill that fits one, as it always was', () => {
    const small = new RunFields(lines, FIELD_WINDOW_M, 300);
    expect(small.whole).toBe(true);
    expect(small.field).toEqual(buildRunField(lines, FIELD_WINDOW_M, 300));
    expect(small.follow(9999, 9999)).toBe(false);
  });

  it('build the next window a little at a time and swap it in whole', () => {
    const fields = new RunFields(lines, 2000, 2000, { x: 300, z: 300 });
    const first = fields.field;
    let frames = 0;
    let swapped = false;
    while (!swapped && frames < 10_000) {
      swapped = fields.follow(300, 300 + FIELD_RECENTRE_M + 10, 0.2);
      frames++;
    }
    expect(swapped).toBe(true);
    expect(frames).toBeGreaterThan(1);
    expect(fields.field).not.toBe(first);
    expect(fields.field.half).toHaveLength(fields.field.data.length);
    expect(fields.centre.z).toBeCloseTo(300 + FIELD_RECENTRE_M + 10, 0);
  });

  it('keeps Hart in one field', () => {
    const hill = loadHart();
    expect(new RunFields(groomedLines(hill.runs), hill.terrain.localWidth, hill.terrain.localHeight).whole).toBe(true);
  });
});

describe('ground tiles', () => {
  it('step coarser with distance', () => {
    expect(tileStep(0)).toBe(1);
    expect(tileStep(10_000)).toBe(TILE_DETAIL[TILE_DETAIL.length - 1].step);
    for (let d = 0; d < 5000; d += 100) expect(tileStep(d + 100)).toBeGreaterThanOrEqual(tileStep(d));
  });

  it('always reach both edges of a tile, so neighbours meet', () => {
    expect(tileLines(64, 128, 8)).toEqual([64, 72, 80, 88, 96, 104, 112, 120, 128]);
    expect(tileLines(1408, 1431, 16)).toEqual([1408, 1424, 1431]);
  });
});

describe('clearing trees by a line index', () => {
  it('keeps poles exactly five metres apart, including across a cell edge', () => {
    const poles = new LineReach([], 5);
    expect(poles.near(2, -17)).toBe(false);
    poles.addPoint({ x: -2, z: -17 });
    expect(poles.near(2, -17, false)).toBe(true);
    expect(poles.near(2, -14, false)).toBe(false);
    expect(poles.near(2, -14)).toBe(true);
    poles.addPoint({ x: 2, z: -14 });
    expect(poles.near(2, -14, false)).toBe(true);
  });

  it('answers as measuring to every run does', () => {
    const hill = loadHart();
    const runs = hill.runs.map((r) => r.local);
    const reach = new LineReach(runs, 5.5);
    for (const tree of hill.trees) {
      const brute = runs.some((line) => distanceToPath(tree.x, tree.z, line) <= 5.5);
      expect(reach.near(tree.x, tree.z)).toBe(brute);
    }
  });
});
