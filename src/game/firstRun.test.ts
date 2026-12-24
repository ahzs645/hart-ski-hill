import { expect, it } from 'vitest';
import { loadPackage } from '../hill/package.fixture';
import { firstRun, rollsAway } from './firstRun';

it("opens Hart on its terrain park, as it always has", () => {
  expect(firstRun(loadPackage('hart-highlands'))?.name).toBe('Terrain Park');
});

it('opens a large hill on a long easy run that starts on a slope', () => {
  const hill = loadPackage('revelstoke');
  const run = firstRun(hill)!;
  expect(run.difficulty).toBe('easy');
  expect(run.lengthM).toBeGreaterThan(1500);
  expect(rollsAway(hill, run)).toBe(true);
  // The longest easy run starts with a hundred metres of flat, where a rider stood still.
  const longest = hill.runs.filter((r) => r.difficulty === 'easy').reduce((a, b) => (a.lengthM >= b.lengthM ? a : b));
  expect(rollsAway(hill, longest)).toBe(false);
});
