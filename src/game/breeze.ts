/**
 * The wind over the hill: where it goes, and how hard it is blowing this moment. One account of it, so the falling
 * snow leans, the thrown snow drifts, the ears hear it and the trees shed in the same gust. A pure function of the
 * hill's clock: no chance in it, so a replay has the wind the run had. It moves only what is seen and heard, never
 * the rider.
 */

import type { RideConditions } from './rideRenderer';

export interface Breeze {
  /** Metres a second, in the hill's frame. */
  x: number;
  z: number;
  /** How much of a gust is blowing, 0 to 1. */
  gust: number;
}

/** Between gusts and at the height of one, metres a second near the ground. */
const BLOWS: Record<RideConditions['weather'], [number, number]> = {
  clear: [0.5, 2.6],
  overcast: [0.9, 3.6],
  rain: [1.4, 4.6],
  snow: [1.3, 5.2],
};

const smooth = (from: number, to: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

export function breezeAt(clock: number, weather: RideConditions['weather']): Breeze {
  // Waves that never fall into step: long lulls, and now and then two or three gusts close together.
  const swell = 0.45 * Math.sin(clock * 0.19 + 1.1) + 0.33 * Math.sin(clock * 0.43) + 0.22 * Math.sin(clock * 1.07 + 2.3);
  const gust = smooth(0.05, 0.8, swell);
  const [lull, blow] = BLOWS[weather];
  const speed = lull + (blow - lull) * gust + 0.12 * lull * Math.sin(clock * 2.9);
  // Out of the west, as it mostly is over the Interior, backing and veering slowly.
  const way = 0.35 + 0.4 * Math.sin(clock * 0.05) + 0.12 * Math.sin(clock * 0.31);
  return { x: Math.cos(way) * speed, z: Math.sin(way) * speed, gust };
}
