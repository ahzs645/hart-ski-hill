import { describe, expect, it } from 'vitest';
import { Color } from 'three';
import { RIDE_CONDITIONS, type RideConditions } from '../rideRenderer';
import { Atmosphere } from './atmosphere';
import { PALETTE, SUN_DIR } from './light';

const at = (patch: Partial<RideConditions>) => {
  const atmosphere = new Atmosphere();
  atmosphere.set({ ...RIDE_CONDITIONS, ...patch });
  return atmosphere;
};

describe('the ride’s light and air', () => {
  it('is exactly the ride’s own under its own conditions', () => {
    const own = at({});
    expect(own.sunDir.distanceTo(SUN_DIR)).toBeLessThan(1e-12);
    for (const [name, hex] of [
      ['sunColor', PALETTE.sun],
      ['skyLight', PALETTE.skyLight],
      ['groundLight', PALETTE.groundLight],
      ['zenith', PALETTE.zenith],
      ['mid', PALETTE.mid],
      ['horizon', PALETTE.horizon],
      ['haze', PALETTE.haze],
    ] as const) {
      const want = new Color(hex);
      const got = own[name];
      expect([got.r, got.g, got.b]).toEqual([want.r, want.g, want.b]);
    }
    expect(own.sunIntensity).toBe(5.2);
    expect(own.skyIntensity).toBe(1.75);
    expect(own.uniforms.uHazeM.value).toBe(3000);
    expect(own.uniforms.uSunShow.value).toBe(1);
    expect(own.uniforms.uCloud.value).toBe(0);
    expect(own.exposure).toBe(0.92);
    expect(own.litShare).toBe(1);
  });

  it('puts the sun where it is asked, and changes only when the conditions do', () => {
    const atmosphere = new Atmosphere();
    expect(atmosphere.set({ ...RIDE_CONDITIONS, sun: { azimuthDegrees: 180, elevationDegrees: 30 } })).toBe(true);
    // Due south is +z on the hill's plane.
    expect(atmosphere.sunDir.z).toBeCloseTo(Math.cos(Math.PI / 6), 9);
    expect(atmosphere.sunDir.y).toBeCloseTo(0.5, 9);
    expect(atmosphere.set({ ...RIDE_CONDITIONS, sun: { azimuthDegrees: 180, elevationDegrees: 30 } })).toBe(false);
  });

  it('is dark at night, lit by the moon from the moon’s place, and opens the exposure as an eye does', () => {
    const moon = { azimuthDegrees: 180, elevationDegrees: 44, strength: 0.85 };
    const moonless = at({ sun: { azimuthDegrees: 0, elevationDegrees: -30 }, moon: undefined });
    expect(moonless.sunIntensity).toBe(0);
    expect(moonless.uniforms.uSunShow.value).toBe(0);
    // A deep blue, not black: the lit runs are read against it.
    expect(moonless.zenith.r + moonless.zenith.g + moonless.zenith.b).toBeLessThan(0.1);
    expect(moonless.zenith.b).toBeGreaterThan(moonless.zenith.r * 4);
    const night = at({ sun: { azimuthDegrees: 0, elevationDegrees: -30 }, moon });
    // The light comes from the south, 44° up, cool, and the moon shows.
    expect(night.sunDir.z).toBeGreaterThan(0.6);
    expect(night.sunDir.y).toBeCloseTo(Math.sin((44 * Math.PI) / 180), 9);
    expect(night.sunIntensity).toBeGreaterThan(0.5);
    expect(night.sunColor.b).toBeGreaterThan(night.sunColor.r);
    expect(night.uniforms.uMoonShow.value).toBeCloseTo(0.85, 9);
    expect(night.exposure).toBeGreaterThan(1.05);
    // Under cloud: the moon dimmed and unseen, the sky darker.
    const cloudy = at({ sun: { azimuthDegrees: 0, elevationDegrees: -30 }, moon, weather: 'overcast' });
    expect(cloudy.sunIntensity).toBeLessThan(night.sunIntensity * 0.2);
    expect(cloudy.uniforms.uMoonShow.value).toBe(0);
    expect(cloudy.skyIntensity).toBeLessThan(night.skyIntensity);
    // While the sun is up the moon lends nothing.
    expect(at({ moon }).sunIntensity).toBe(5.2);
    const overcast = at({ weather: 'overcast' });
    expect(overcast.sunIntensity).toBeLessThan(0.5);
    expect(overcast.uniforms.uSunShow.value).toBe(0);
    expect(overcast.uniforms.uCloud.value).toBe(1);
    const hazy = at({ visibilityKm: 4 });
    expect(hazy.uniforms.uHazeM.value).toBe(1000);
  });
});
