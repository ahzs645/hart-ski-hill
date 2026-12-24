import { expect, it } from 'vitest';
import { schoolTip, stoodFor } from './rideSchool';

const fresh = { steer: false, jump: false, tuck: false };

it('goes through the lessons in order while the rider moves', () => {
  expect(schoolTip(fresh, 0).title).toBe('Steer');
  expect(schoolTip({ ...fresh, steer: true }, 0).title).toBe('Jump');
  expect(schoolTip({ steer: true, jump: true, tuck: false }, 0).title).toBe('Tuck');
  expect(schoolTip({ steer: true, jump: true, tuck: true }, 0).title).toBe('Tuck');
});

it('says how to set off to a rider left standing on the flat, until they have pushed', () => {
  let stood = 0;
  for (let i = 0; i < 120; i += 1) stood = stoodFor(stood, 1 / 60, 0, true);
  expect(schoolTip(fresh, stood).title).toBe('Set off');
  expect(schoolTip({ ...fresh, tuck: true }, stood).title).toBe('Steer');
  expect(stoodFor(stood, 1 / 60, 3, true)).toBe(0);
  // Down in the snow is not standing.
  expect(stoodFor(stood, 1 / 60, 0, false)).toBe(0);
});
