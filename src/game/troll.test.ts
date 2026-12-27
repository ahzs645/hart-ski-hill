import { describe, expect, it } from 'vitest';
import { loadPackage } from '../hill/package.fixture';
import { hillPlaces } from '../hill/places';
import { SkiRouter } from '../hill/router';
import { firstRun, rollsAway } from './firstRun';
import { parkRails } from './world/village';

const hill = loadPackage('troll');

describe('Troll Resort', () => {
  it('uses the four current T-bars and has a rideable terrain park and beginner slope', () => {
    expect(hill.meta.boundary.approximate).toBe(true);
    expect(hill.lifts.map((l) => l.name).sort()).toEqual(['Black', 'Red', 'Silver Lift', 'Yellow']);
    for (const lift of hill.lifts) {
      expect(lift.aerialway).toBe('t-bar');
      expect(lift.endElevation).toBeGreaterThan(lift.startElevation);
    }
    expect(hill.runs.find((r) => r.name === 'Bunny Hill')?.difficulty).toBe('easy');
    expect(parkRails(hill)).toHaveLength(3);
    expect(rollsAway(hill, firstRun(hill)!)).toBe(true);
    expect(hill.meta.stats.verticalDropM).toBeGreaterThan(500);
    expect(hill.trees.length).toBeGreaterThan(100_000);
    for (const run of hill.runs) {
      expect(run.startElevation).toBeGreaterThan(run.endElevation);
      expect(run.local.every((p) => hill.terrain.contains(p.x, p.z))).toBe(true);
    }
  });

  it('routes the main mountain from summit to base and back up via Red and Silver', () => {
    const router = new SkiRouter(hill);
    const [summit, base] = hillPlaces(hill);
    const down = router.findRoute(summit.point, base.point);
    const up = router.findRoute(base.point, summit.point);
    expect(down?.descentM).toBeGreaterThan(480);
    expect(up?.ascentM).toBeGreaterThan(480);
    expect(up?.steps.filter((s) => s.kind === 'lift').map((s) => s.name)).toEqual(['Red', 'Silver Lift']);
  });
});
