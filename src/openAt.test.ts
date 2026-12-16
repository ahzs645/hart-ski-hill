import { describe, expect, it } from 'vitest';
import { openAtOf } from './openAt';

describe('openAtOf', () => {
  it('opens the trail map when nothing is asked', () => {
    expect(openAtOf('')).toEqual({ ride: false, runWayId: null });
  });

  it('starts riding, at a run when one is named', () => {
    expect(openAtOf('?view=ride')).toEqual({ ride: true, runWayId: null });
    expect(openAtOf('?run=1429139075')).toEqual({ ride: true, runWayId: 1429139075 });
  });

  it('ignores a run that is not a way', () => {
    for (const run of ['x', '-3', '1.5', '']) expect(openAtOf(`?run=${run}`).ride).toBe(false);
  });
});
