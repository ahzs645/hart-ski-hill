/**
 * How deep the rider sinks in soft snow. Only what is drawn: the ride goes over the snow as it always has, so its times
 * still compare. Numbers only, and nothing random: the same ride sinks the same way again.
 *
 * The depth by speed is First Tracks' (`deq` in src/film/ride.py), Copyright (c) 2026 Robin Witzner, MIT licence: see
 * NOTICE.md. Past its fastest, 14 m/s, the gear goes on rising here.
 */

import { landing, Springs } from './figure/motion';

/** Deepest, standing still in untouched snow, metres. */
export const SINK_M = 0.36;
/** A board is wider than two skis and floats higher. */
const BOARD_SHARE = 0.82;

export interface Sinking {
  /** 0 on a groomed run, 1 in untouched snow. */
  powder: number;
  speed: number;
  board: boolean;
  /** What the legs carry, body weights. */
  weight: number;
  /** On the snow, and carried by nothing else. */
  on: boolean;
  impact: number;
  landed: number;
}

/** Where the gear settles at a speed, metres down: slow is deep, and speed floats it. */
export function floats(speed: number): number {
  const fast = Math.max(0, speed - 14);
  return SINK_M - 0.0105 * Math.min(speed, 14) - 0.008 * Math.min(fast, 12);
}

export class PowderSink {
  private readonly springs = new Springs();

  /** Metres down now; there at once when `dt` is 0. */
  step(s: Sinking, dt: number): number {
    const soft = Math.min(1, Math.max(0, (s.powder - 0.15) / 0.7));
    const pressed = Math.min(1.35, Math.max(0.6, 1 + 0.35 * (s.weight - 1)));
    const deep = floats(s.speed) * pressed + 0.3 * landing(s.impact, s.landed);
    const to = s.on ? soft * (s.board ? BOARD_SHARE : 1) * deep : 0;
    return Math.max(0, this.springs.to('deep', to, s.on ? 9 : 16, dt));
  }
}
