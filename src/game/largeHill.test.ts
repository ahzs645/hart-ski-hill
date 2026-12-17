/**
 * A hill larger than one run field, one terrain mesh or one tree square (README, "A large hill"):
 * Revelstoke's package, routed and ridden headless on board and skis as `hartRide.test.ts` rides Hart.
 */
import { describe, expect, it } from 'vitest';
import { groomingOf } from '../hill/grooming';
import { loadPackage } from '../hill/package.fixture';
import { hillPlaces } from '../hill/places';
import { SkiRouter } from '../hill/router';
import type { Gear } from './rider';
import { Riding, type RideEvent } from './riding';
import { clearTrees, LineReach, standingTrees } from './world/forest';
import { WHOLE_GROUND_CELLS } from './world/ground';
import { createRideGround } from './world/rideGround';
import { groomedLines, RunFields } from './world/runField';
import { snowShapes } from './world/snowShapes';
import { parkRails } from './world/village';

const hill = loadPackage('revelstoke');
const fields = new RunFields(groomedLines(hill.runs), hill.terrain.localWidth, hill.terrain.localHeight);
const ground = createRideGround(hill, {
  field: fields.field,
  fields,
  shapes: snowShapes(hill.runs),
  trees: standingTrees(hill),
  rails: parkRails(hill),
});

describe('a large hill package', () => {
  it('is larger than one field, one ground mesh and one tree square of the old format', () => {
    expect(fields.whole).toBe(false);
    expect(hill.terrain.width * hill.terrain.height).toBeGreaterThan(WHOLE_GROUND_CELLS);
    expect(hill.meta.trees!.spanM).toBeGreaterThan(3276);
    expect(hill.meta.trees!.unitM).toBe(0.125);
    expect(hill.trees).toHaveLength(hill.meta.trees!.count);
    expect(hill.meta.trees!.found).toBeGreaterThanOrEqual(hill.meta.trees!.count);
    // The trees reach past the hill on every side.
    const xs = hill.trees.map((t) => t.x);
    const zs = hill.trees.map((t) => t.z);
    expect(Math.min(...xs.slice(0, 50_000))).toBeLessThan(0);
    expect(Math.max(...zs.slice(-50_000))).toBeGreaterThan(hill.terrain.localHeight);
  });

  it('has its runs, lifts, glades and the land around it', () => {
    expect(hill.runs.length).toBeGreaterThan(60);
    expect(new Set(hill.lifts.map((l) => l.aerialway))).toEqual(new Set(['gondola', 'chair_lift', 'magic_carpet']));
    expect(hill.areas.filter((a) => a.kind === 'glade').length).toBeGreaterThan(10);
    expect(hill.runs.some((r) => r.gladed)).toBe(true);
    expect(hill.meta.stats.verticalDropM).toBeGreaterThan(1500);
    for (const run of hill.runs) expect(run.startElevation).toBeGreaterThanOrEqual(run.endElevation);
    for (const lift of hill.lifts) expect(lift.endElevation).toBeGreaterThan(lift.startElevation);
    expect(hill.land.around).not.toBeNull();
  });

  it('keeps the trees of its glades and clears its groomed runs', () => {
    const groomed = new LineReach(hill.runs.filter((r) => !r.gladed).map((r) => r.local), 5.5);
    const lifts = new LineReach(hill.lifts.map((l) => l.local), 3.5);
    const glades = new LineReach(hill.runs.filter((r) => r.gladed).map((r) => r.local), 4);
    const kept = new Set(clearTrees(hill));
    const onGlades = hill.trees.filter((t) => glades.near(t.x, t.z) && !groomed.near(t.x, t.z) && !lifts.near(t.x, t.z));
    expect(onGlades.length).toBeGreaterThan(20);
    expect(onGlades.every((t) => kept.has(t))).toBe(true);
    const onRuns = hill.trees.filter((t) => hill.terrain.contains(t.x, t.z, 10) && groomed.near(t.x, t.z));
    expect(onRuns.some((t) => kept.has(t))).toBe(false);
  });
});

describe('routing a large hill', () => {
  const router = new SkiRouter(hill);
  const places = hillPlaces(hill);
  const summit = places.find((p) => p.id === 'hill:summit')!.point;
  const base = places.find((p) => p.id === 'hill:base')!.point;

  it('goes from the summit to the base on its runs', () => {
    const route = router.findRoute(summit, base);
    expect(route).not.toBeNull();
    expect(route!.steps.some((s) => s.kind === 'run')).toBe(true);
    expect(route!.descentM).toBeGreaterThan(1000);
  });

  it('goes back up by lift', () => {
    const bottom = hill.lifts.reduce((a, b) => (a.startElevation < b.startElevation ? a : b)).local[0];
    const top = hill.lifts.reduce((a, b) => (a.endElevation > b.endElevation ? a : b));
    const route = router.findRoute(bottom, top.local[top.local.length - 1]);
    expect(route).not.toBeNull();
    expect(route!.steps.filter((s) => s.kind === 'lift').length).toBeGreaterThan(0);
    expect(route!.ascentM).toBeGreaterThan(1000);
  });
});

/**
 * Rides a run down its line: steering at a point a little way down the line from the nearest one
 * (a long run bends more than Hart's), tucked while slow, standing up and then braking as a person
 * would on a long steep pitch. How much of the run it got down, and any fall or knock.
 */
function rideDown(raw: { x: number; z: number }[], gear: Gear, seconds: number, fastest = 17) {
  const line = resampleLine(raw, 3);
  const ride = new Riding(ground, { gravityScale: 1, dragScale: 1, turnScale: 1, boostStrength: 1, falls: true });
  ride.gear = gear;
  ride.place(line[0].x, line[0].z, Math.atan2(line[1].x - line[0].x, line[1].z - line[0].z));
  const events: RideEvent[] = [];
  let at = 0;
  for (let t = 0; at < line.length - 2 && t < seconds; t += 1 / 60) {
    for (let k = at; k < Math.min(line.length, at + 12); k++) {
      if (Math.hypot(line[k].x - ride.pos.x, line[k].z - ride.pos.z) < Math.hypot(line[at].x - ride.pos.x, line[at].z - ride.pos.z)) at = k;
    }
    const aim = line[Math.min(line.length - 1, at + 4)];
    const toAim = Math.atan2(aim.x - ride.pos.x, aim.z - ride.pos.z);
    // Among trees (a glade), take the clear way nearest the line: no trunk within a board's width
    // over the next few metres.
    const clear = (heading: number) =>
      [1.5, 3, 4.5, 6].every((ahead) =>
        [-0.6, 0, 0.6].every((side) => {
          const x = ride.pos.x + Math.sin(heading) * ahead + Math.cos(heading) * side;
          const z = ride.pos.z + Math.cos(heading) * ahead - Math.sin(heading) * side;
          return !ground.treeAt(x, z);
        }),
      );
    let heading = toAim;
    if (!clear(toAim)) {
      const ways = Array.from({ length: 31 }, (_, k) => toAim + (k - 15) * 0.07).filter(clear);
      if (ways.length) heading = ways.reduce((a, b) => (Math.abs(a - toAim) < Math.abs(b - toAim) ? a : b));
    }
    const off = heading - ride.heading;
    const steer = ride.grounded ? Math.max(-1, Math.min(1, -3 * Math.atan2(Math.sin(off), Math.cos(off)))) : 0;
    const brake = ride.speed > fastest;
    events.push(...ride.step(1 / 60, { steer, tuck: ride.speed < fastest * 0.75, brake, boost: false, grab: false }, { wing: false, suit: false }));
  }
  return { reached: (at + 2) / line.length, falls: events.filter((e) => e.type === 'fall' || e.type === 'bump') };
}

/** Points every `step` metres along a line. */
function resampleLine(line: { x: number; z: number }[], step: number) {
  const out = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  return out;
}

describe('riding a large hill', () => {
  const longest = hill.runs.reduce((a, b) => (a.lengthM > b.lengthM ? a : b));
  const blue = hill.runs.filter((r) => r.difficulty === 'intermediate' && r.lengthM > 600)[0];
  const black = hill.runs.filter((r) => r.difficulty === 'advanced' && r.lengthM > 400)[0];

  it.each(
    [longest, ...hill.runs.filter((r) => r.gladed), blue, black].flatMap((run) => (['board', 'skis'] as Gear[]).map((gear) => [run.displayName, gear, run] as const)),
  )('%s can be ridden to its bottom (%s)', (_name, gear, run) => {
    // A glade is ridden slowly, among its trees: a knock on a trunk is a glade's, a fall is not.
    const { reached, falls } = rideDown(run.local, gear, 1500, run.gladed ? 5 : 17);
    expect(reached).toBe(1);
    expect(falls.filter((e) => !run.gladed || e.type === 'fall')).toEqual([]);
  });

  it('feels the same grooming from a window as from a field of the whole square', () => {
    const run = longest;
    for (const p of run.local.filter((_, i) => i % 7 === 0)) {
      const snow = ground.surfaceAt(p.x, p.z);
      expect(snow.groomed).toBeGreaterThan(0.5);
      expect(snow.firm).toBeCloseTo(groomingOf(run).firm, 5);
    }
  });
});
