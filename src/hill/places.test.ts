import { expect, it } from 'vitest';
import { loadPackage } from './package.fixture';
import { hillPlaces, rideAlongRoute } from './places';
import { SkiRouter } from './router';

it.each(['hart-highlands', 'revelstoke'] as const)('starts a planned ride at %s on its first run, facing down it', (id) => {
  const hill = loadPackage(id);
  const [summit, base] = hillPlaces(hill);
  const route = new SkiRouter(hill).findRoute(summit.point, base.point)!;
  // The highest ground is off the trails: the route skates to its first run.
  expect(route.steps[0].kind).toBe('access');
  const { start, heading } = rideAlongRoute(route, 'Summit to Base');
  const run = route.steps.find((step) => step.kind === 'run')!;
  expect(start).toEqual(run.geometry[0]);
  const next = run.geometry[1];
  const way = { x: next.x - start!.x, z: next.z - start!.z };
  const length = Math.hypot(way.x, way.z);
  expect(Math.sin(heading!)).toBeCloseTo(way.x / length, 5);
  expect(Math.cos(heading!)).toBeCloseTo(way.z / length, 5);
});
