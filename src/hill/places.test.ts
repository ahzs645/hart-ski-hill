import { expect, it } from 'vitest';
import { loadPackage } from './package.fixture';
import { groupedRuns, hillPlaces, rideAlongRoute, rideFromLift } from './places';
import { SkiRouter } from './router';

it.each(['hart-highlands', 'revelstoke'] as const)('starts a planned ride at %s on its first run, facing down it', (id) => {
  const hill = loadPackage(id);
  const [summit, base] = hillPlaces(hill);
  const route = new SkiRouter(hill).findRoute(summit.point, base.point)!;
  expect(route.steps[0].kind).toBe('skate');
  const { start, heading } = rideAlongRoute(route, 'Summit to Base');
  const run = route.steps.find((step) => step.kind === 'run')!;
  expect(start).toEqual(run.geometry[0]);
  const next = run.geometry[1];
  const way = { x: next.x - start!.x, z: next.z - start!.z };
  const length = Math.hypot(way.x, way.z);
  expect(Math.sin(heading!)).toBeCloseTo(way.x / length, 5);
  expect(Math.cos(heading!)).toBeCloseTo(way.z / length, 5);
});

it('starts a ride up at the bottom of a lift, facing up it', () => {
  for (const lift of loadPackage('revelstoke').lifts) {
    const { start, heading, liftId } = rideFromLift(lift);
    const [bottom, next] = lift.local;
    expect({ start, liftId }).toEqual({ start: bottom, liftId: lift.id });
    expect(lift.startElevation).toBeLessThan(lift.endElevation);
    expect(Math.sin(heading!) * (next.x - bottom.x) + Math.cos(heading!) * (next.z - bottom.z)).toBeGreaterThan(0);
  }
});

it.each([['troll', 38], ['revelstoke', 71], ['hart-highlands', 12]] as const)('groups all %s endpoints by piste', (id, count) => {
  const hill = loadPackage(id);
  const places = hillPlaces(hill).filter((p) => p.group === 'Runs');
  expect(new Set(places.map((p) => p.label)).size).toBe(count * 2);
  expect(places.length).toBe(count * 2);
  for (const { top, bottom, parts } of groupedRuns(hill.runs)) {
    expect(top.startElevation).toBe(Math.max(...parts.map((p) => p.startElevation)));
    expect(bottom.endElevation).toBe(Math.min(...parts.map((p) => p.endElevation)));
    expect(places.find((p) => p.id === `run:${top.id}:top`)?.point).toEqual(top.local[0]);
    expect(places.find((p) => p.id === `run:${bottom.id}:bottom`)?.point).toEqual(bottom.local.at(-1));
  }
});

it('follows a mapped hike to the North Bowl without treating it as a ski run', () => {
  const hill = loadPackage('revelstoke');
  const places = hillPlaces(hill);
  const route = new SkiRouter(hill).findRoute(places[1].point, places.find((p) => p.label === 'Greely Bowl — top')!.point);
  expect(route?.steps.find((s) => s.kind === 'hike')).toMatchObject({ name: 'Hike · North Bowl Traverse' });
  expect(hill.hikes?.some((h) => h.name.includes('Subpeak'))).toBe(false);
});

it('does not invent an uphill path to a glade or a descent from Black', () => {
  const hill = loadPackage('troll');
  const places = hillPlaces(hill);
  const router = new SkiRouter(hill);
  const base = places[1].point;
  const black = places.find((p) => p.label === 'Black — top')!.point;
  expect(router.findRoute(black, base)).toBeNull();
  expect(router.findRoute(base, black)?.steps.some((s) => s.name === 'Black')).toBe(true);
  for (const name of ['Norwegian Wood', 'Scotch Rocks', 'Reiters Run']) {
    const run = hill.runs.find((r) => r.name === name)!;
    expect(router.findRoute(base, run.local[0])).toBeNull();
    expect(router.findRoute(run.local[0], base)).not.toBeNull();
    const entry = router.reachableEntry(base, run.id);
    if (entry) expect(router.findRoute(base, entry)).not.toBeNull();
  }
});
