/**
 * Where the stars are: the real ones, over the hill, at the hour the ride's sun says. Worked out from the sun as it is
 * drawn rather than from a clock, so the stars agree with the light whatever set it, and a stated night is midnight of
 * the day. Numbers only, for either picture.
 */

import type { RideConditions } from '../rideRenderer';
import { STAR_TABLE } from './starTable';

const RAD = Math.PI / 180;
const turn = (degrees: number) => ((degrees % 360) + 360) % 360;

/** How far round the sky has turned: the right ascension due south, degrees, for a sun seen at a place on a day. */
export function siderealDegrees(
  sun: { azimuthDegrees: number; elevationDegrees: number },
  latitudeDegrees: number,
  day: Date,
): number {
  const az = sun.azimuthDegrees * RAD;
  const el = sun.elevationDegrees * RAD;
  const lat = latitudeDegrees * RAD;
  const hourAngle = Math.atan2(
    -Math.sin(az) * Math.cos(el),
    Math.sin(el) * Math.cos(lat) - Math.cos(el) * Math.cos(az) * Math.sin(lat),
  );
  // The sun among the stars that day (the Astronomical Almanac's low-precision formula, good to 0.01 degrees).
  const n = day.getTime() / 86_400_000 + 2_440_587.5 - 2_451_545;
  const g = (357.528 + 0.9856003 * n) * RAD;
  const along = (280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const sunAt = Math.atan2(Math.cos(23.439 * RAD) * Math.sin(along), Math.cos(along));
  return turn((sunAt + hourAngle) / RAD);
}

interface Star {
  ra: number;
  dec: number;
  brightness: number;
  warmth: number;
}

let table: Star[] | null = null;
function stars(): Star[] {
  if (table) return table;
  const bytes = Uint8Array.from(atob(STAR_TABLE), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  table = Array.from({ length: bytes.length / 6 }, (_, i) => {
    const magnitude = view.getUint8(i * 6 + 4) / 32 - 2;
    return {
      ra: (view.getUint16(i * 6, true) / 65536) * 2 * Math.PI,
      dec: ((view.getInt16(i * 6 + 2, true) / 32767) * Math.PI) / 2,
      // A screen holds less of a range than the sky: each magnitude a little less than its true 2.5 times.
      brightness: Math.min(1, 10 ** (-0.27 * (magnitude + 0.5))),
      warmth: Math.min(1, Math.max(0, (view.getUint8(i * 6 + 5) / 100 - 0.5 + 0.2) / 1.6)),
    };
  });
  return table;
}

/**
 * The stars up, five numbers each: the way to it on the hill's own plane (`x` east, `y` up, `z` south), how bright
 * (0 to 1) and how warm its colour (0 blue, 1 orange). Empty with no `stars` in the conditions.
 */
export function starsUp({ stars: sky }: Pick<RideConditions, 'stars'>): Float32Array {
  if (!sky) return new Float32Array(0);
  const lat = sky.latitudeDegrees * RAD;
  const out: number[] = [];
  for (const { ra, dec, brightness, warmth } of stars()) {
    const hour = sky.siderealDegrees * RAD - ra;
    const up = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hour);
    if (up < 0.01) continue;
    const east = -Math.cos(dec) * Math.sin(hour);
    const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(hour);
    out.push(east, up, -north, brightness, warmth);
  }
  return Float32Array.from(out);
}

/** How far the stars are out: none until the sun is 4 degrees under, all by 12, none through cloud, fewer by moonlight. */
export function starlight({ sun, cloudCover, weather, moon }: RideConditions): number {
  const t = Math.min(1, Math.max(0, (-sun.elevationDegrees - 4) / 8));
  const cloud = weather === 'clear' ? cloudCover : 1;
  return t * t * (3 - 2 * t) * (1 - cloud) * (1 - 0.3 * (moon?.strength ?? 0));
}
