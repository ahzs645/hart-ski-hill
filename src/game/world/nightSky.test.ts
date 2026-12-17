import { describe, expect, it } from 'vitest';
import { RIDE_CONDITIONS } from '../rideRenderer';
import { siderealDegrees, starlight, starsUp } from './nightSky';

const DAY = new Date('2026-12-21T12:00:00Z');
const MIDNIGHT = { azimuthDegrees: 0, elevationDegrees: -30 };
const near = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('the night sky', () => {
  it('turns with the sun: at the solstice the sun is at 18 h, so midnight has 6 h due south', () => {
    expect(near(siderealDegrees(MIDNIGHT, 51, DAY), 90)).toBeLessThan(1);
    // Noon: the sun itself is due south.
    expect(near(siderealDegrees({ azimuthDegrees: 180, elevationDegrees: 15.6 }, 51, DAY), 270)).toBeLessThan(1);
    // A sun just set in the west is past south: more of the sky has gone by than at noon.
    const dusk = siderealDegrees({ azimuthDegrees: 235, elevationDegrees: -3 }, 51, DAY);
    expect(near(dusk, 270 + 60)).toBeLessThan(8);
  });

  it('puts the pole star as high as the place is north, and Sirius low in the south of a December midnight', () => {
    const up = starsUp({ stars: { siderealDegrees: 101.3, latitudeDegrees: 51 } });
    const all = Array.from({ length: up.length / 5 }, (_, i) => [...up.subarray(i * 5, i * 5 + 5)]);
    expect(all.length).toBeGreaterThan(500);
    for (const [x, y, z] of all) expect(Math.hypot(x, y, z)).toBeCloseTo(1, 4);
    // The brightest is Sirius: due south (+z), 90 - 51 - 16.7 degrees up.
    const [sirius] = all;
    expect(sirius[3]).toBe(1);
    expect(sirius[2]).toBeGreaterThan(0.9);
    expect((Math.asin(sirius[1]) * 180) / Math.PI).toBeCloseTo(22.3, 0);
    const pole = all.find(([x, y, z]) => z < 0 && Math.abs(x) < 0.02 && Math.abs((Math.asin(y) * 180) / Math.PI - 51) < 1);
    expect(pole).toBeDefined();
  });

  it('comes out as the sun goes, and not through cloud', () => {
    const at = (elevationDegrees: number, weather: 'clear' | 'snow' = 'clear') =>
      starlight({ ...RIDE_CONDITIONS, sun: { azimuthDegrees: 0, elevationDegrees }, weather, moon: undefined });
    expect(at(8)).toBe(0);
    expect(at(-3)).toBe(0);
    expect(at(-8)).toBeGreaterThan(0.3);
    expect(at(-30)).toBe(1);
    expect(at(-30, 'snow')).toBe(0);
    expect(starsUp({}).length).toBe(0);
  });
});
