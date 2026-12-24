/** The tips a first ride opens with: what to try next, and how to set off from flat snow. */

export type SchoolStep = 'steer' | 'jump' | 'tuck';
export const SCHOOL_ORDER: readonly SchoolStep[] = ['steer', 'jump', 'tuck'];

interface SchoolTip { title: string; keys: string; touch: string }

const TIPS: Record<SchoolStep, SchoolTip> = {
  steer: { title: 'Steer', keys: 'A / D or ← / →', touch: 'drag your left thumb' },
  jump: { title: 'Jump', keys: 'tap Space or hold and release', touch: 'tap Jump or hold and release' },
  tuck: { title: 'Tuck', keys: 'hold W; S brakes', touch: 'push your thumb up; down brakes' },
};
const SET_OFF: SchoolTip = { title: 'Set off', keys: 'hold W to push', touch: 'hold your thumb up to push' };

/** Standing this long is being stuck, seconds, under this pace, m/s. */
const STILL = { seconds: 1.5, under: 0.35 };

/** How long the rider has stood still, `dt` on. */
export function stoodFor(was: number, dt: number, speed: number, free: boolean): number {
  return free && speed < STILL.under ? was + dt : 0;
}

/** The tip to show. Steering does nothing for a rider standing on the flat, so there the push comes first. */
export function schoolTip(done: Readonly<Record<SchoolStep, boolean>>, stood: number): SchoolTip {
  if (!done.tuck && stood >= STILL.seconds) return SET_OFF;
  return TIPS[SCHOOL_ORDER.find((step) => !done[step]) ?? SCHOOL_ORDER[SCHOOL_ORDER.length - 1]];
}
