import { describe, expect, it } from 'vitest';
import { groomingOf } from '../../hill/grooming';
import { loadHart } from '../../hill/hart.fixture';
import { standingTrees } from './forest';
import { planLifts } from './lifts/plan';
import { distanceToPath } from './lineReach';
import { poolLight } from './nightLights';
import { LAMP_NEAR_M, lampShare, nearestLamps, planNightLamps, POST_HIGH_M, type NightLamp } from './nightPlan';

const hill = loadHart();
const world = { lifts: planLifts(hill), trees: standingTrees(hill) };

describe('the lamps on a hill by night', () => {
  const posts = (which: 'mapped' | 'groomed' | 'none') => planNightLamps(hill, world, which).filter((lamp) => lamp.kind === 'post');

  it('stand only along the runs that are lit, and at every station whatever is chosen', () => {
    expect(posts('none')).toEqual([]);
    // Nothing marks a run at Hart as lit.
    expect(posts('mapped')).toEqual([]);
    expect(planNightLamps(hill, world, 'none')).toHaveLength(world.lifts.filter((lift) => lift.kind !== 'carpet').length * 2);
    const [run] = hill.runs.filter((r) => !r.gladed);
    run.lit = true;
    try {
      const lit = posts('mapped');
      expect(lit.length).toBeGreaterThan(2);
      const reach = groomingOf(run).halfWidthM + 2;
      for (const { foot } of lit) expect(distanceToPath(foot!.x, foot!.z, run.local)).toBeLessThan(reach);
    } finally {
      delete run.lit;
    }
  });

  it('stand where the hill has its own, and nowhere else unless every run is asked for', () => {
    const [run] = hill.runs.filter((r) => !r.gladed);
    const middle = run.local[Math.floor(run.local.length / 2)];
    hill.lampPosts = [{ x: middle.x + 14, z: middle.z }, { ...middle }, { x: -500, z: -500 }];
    try {
      const own = posts('mapped');
      expect(own).toHaveLength(2);
      own.forEach(({ foot, at, toward, pool }, i) => {
        expect(Math.hypot(foot!.x - hill.lampPosts![i].x, foot!.z - hill.lampPosts![i].z)).toBeLessThan(6.1);
        expect(foot!.y).toBeCloseTo(hill.land.elevationAt(foot!.x, foot!.z), 5);
        expect(Math.hypot(pool.x - foot!.x, pool.z - foot!.z)).toBeLessThan(16.1);
        expect(toward.y).toBeLessThan(0);
        expect(Math.hypot(at.x - foot!.x, at.z - foot!.z)).toBeCloseTo(1.2, 5);
      });
      expect(posts('none')).toEqual([]);
      expect(posts('groomed').slice(0, 2)).toEqual(own);
      expect(posts('groomed').length).toBeGreaterThan(20);
    } finally {
      delete hill.lampPosts;
    }
  });

  it('keep off the groomed snow, stand on the ground and shine down on it', () => {
    const lit = posts('groomed');
    expect(lit.length).toBeGreaterThan(30);
    for (const { foot, at, toward, pool } of lit) {
      for (const run of hill.runs.filter((r) => !r.gladed)) expect(distanceToPath(foot!.x, foot!.z, run.local)).toBeGreaterThan(groomingOf(run).halfWidthM + 1);
      expect(foot!.y).toBeCloseTo(hill.land.elevationAt(foot!.x, foot!.z), 5);
      expect(at.y - foot!.y).toBeCloseTo(POST_HIGH_M, 5);
      expect(Math.hypot(toward.x, toward.y, toward.z)).toBeCloseTo(1, 6);
      expect(toward.y).toBeLessThan(-0.2);
      expect(pool.y).toBeCloseTo(hill.land.elevationAt(pool.x, pool.z), 5);
    }
  });

  it('come up as the sun goes down', () => {
    const at = (elevationDegrees: number) => lampShare({ sun: { azimuthDegrees: 0, elevationDegrees } });
    expect([at(8), at(1), at(-5), at(-30)]).toEqual([0, 0, 1, 1]);
    expect(at(-2)).toBeCloseTo(0.5, 5);
  });

  it('never come on or go out in one step as the rider passes', () => {
    const lamps = Array.from({ length: 40 }, (_, i) => ({ at: { x: i * 30, y: 9, z: 0 } }) as NightLamp);
    let before = new Map<NightLamp, number>();
    for (let x = 0; x < 900; x += 0.5) {
      const { lamps: near, reachM } = nearestLamps(lamps, { x, z: 0 }, 4);
      expect(near.length).toBeLessThanOrEqual(4);
      expect(reachM).toBeLessThanOrEqual(LAMP_NEAR_M);
      const now = new Map(near.map(({ lamp, share }) => [lamp, share]));
      if (x > 0) for (const lamp of new Set([...before.keys(), ...now.keys()])) expect(Math.abs((now.get(lamp) ?? 0) - (before.get(lamp) ?? 0))).toBeLessThan(0.06);
      before = now;
    }
  });

  it('lay their light on the snow, brightest under each lamp', () => {
    const lamp = { pool: { x: 50, y: 0, z: 30 }, poolM: 20, kind: 'post' } as NightLamp;
    const light = poolLight([lamp], { x: 0, z: 0, wide: 100, long: 100 }, 100);
    expect(light[30 * 100 + 50]).toBeGreaterThan(250);
    expect(light[30 * 100 + 62]).toBeLessThan(light[30 * 100 + 56]);
    expect(light[30 * 100 + 75]).toBe(0);
  });
});
