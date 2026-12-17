/** A hill's lifts worked out over its snow and its runs, once for the ride and both its pictures. */

import type { Hill } from '../../../hill/loadHill';
import { LineReach } from '../forest';
import { LiftLine } from './liftLine';

/** A tower this near a run's line stands on it, and one this near is padded. */
const ON_RUN_M = 9;
const BY_RUN_M = 11;

export function planLifts(hill: Hill): LiftLine[] {
  const runs = hill.runs.filter((run) => !run.gladed).map((run) => run.local);
  const on = new LineReach(runs, ON_RUN_M);
  const by = new LineReach(runs, BY_RUN_M);
  const site = {
    groundAt: (x: number, z: number) => hill.land.elevationAt(x, z),
    onRun: (x: number, z: number) => on.near(x, z),
    byRun: (x: number, z: number) => by.near(x, z),
  };
  return hill.lifts
    .filter((lift) => lift.local.length > 1)
    .map(({ id, displayName, aerialway, local, seats, perHour, rideMinutes, stations }) =>
      new LiftLine({ id, name: displayName, aerialway, line: local, seats, perHour, rideMinutes, stations }, site));
}
