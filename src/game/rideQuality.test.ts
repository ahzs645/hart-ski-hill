import { describe, expect, it } from 'vitest';
import { mobilePixelRatio, MOBILE_FARTHEST_M, MOBILE_START, RideQuality } from './rideQuality';

/** Supply rAF timestamps without sleeping or depending on the speed of the test machine. */
function clock(mobile = true) {
  const quality = new RideQuality(mobile);
  let now = 0;
  quality.sample(now);
  function frames(count: number, ms: number) {
    const changes: string[] = [];
    for (let i = 0; i < count; i++) {
      const change = quality.sample(now += ms);
      if (change) changes.push(change);
    }
    return changes;
  }
  return { quality, frames };
}

describe('ride frame budgets', () => {
  it('starts at phone detail, adds one step at a time and stops at the ceiling', () => {
    const { quality, frames } = clock();
    expect(quality.detail).toEqual(MOBILE_START);
    expect(frames(299, 1000 / 60)).toEqual([]);
    expect(frames(10, 1000 / 60)).toEqual(['raise']);
    expect(quality.detail?.ratio).toBe(1.75);
    expect(frames(3600, 1000 / 120)).toEqual(['raise', 'raise', 'raise']);
    expect(quality.detail).toMatchObject({ ratio: 2.5, farM: MOBILE_FARTHEST_M, contactShading: true });
  });

  it('protects a slow phone, then waits before restoring detail and effects', () => {
    const { quality, frames } = clock();
    expect(frames(80, 25)).toEqual(['lower']);
    expect(frames(20, 50)).toEqual(['lower']);
    expect(quality.detail).toMatchObject({ ratio: 1, reduceEffects: true, shadowSize: 1024 });
    expect(frames(60, 50)).toEqual([]);
    expect(frames(800, 10)).toEqual([]);
    expect(frames(100, 10)).toEqual(['raise']);
    expect(quality.detail?.reduceEffects).toBe(false);
    expect(frames(500, 10)).toEqual(['raise']);
    expect(quality.detail).toEqual(MOBILE_START);
  });

  it('ignores a hitch, middling performance and stale samples across a pause or rotation', () => {
    const { quality, frames } = clock();
    frames(1, 450);
    frames(340, 20);
    frames(250, 16);
    quality.reset();
    frames(90, 16);
    frames(30, 34);
    frames(1, 5000);
    frames(30, 34);
    expect(quality.detail).toEqual(MOBILE_START);
  });

  it('responds to repeated missed frames even with a fast average', () => {
    const { quality, frames } = clock();
    for (let i = 0; i < 34; i++) {
      frames(3, 10);
      frames(1, 32);
    }
    expect(quality.detail?.ratio).toBe(1.25);
  });

  it('waits longer before retrying a step that repeatedly overloads the device', () => {
    const { frames } = clock();
    expect(frames(20, 50)).toEqual(['lower']);
    expect(frames(1199, 10)).toEqual([]);
    expect(frames(1, 10)).toEqual(['raise']);
    expect(frames(20, 50)).toEqual(['lower']);
    expect(frames(4499, 10)).toEqual([]);
    expect(frames(1, 10)).toEqual(['raise']);
  });

  it('caps the scene by screen density and total pixel count in either orientation', () => {
    const { quality, frames } = clock();
    frames(1500, 16);
    const detail = quality.detail!;
    expect(mobilePixelRatio(detail, 402, 874, 3)).toBe(2.5);
    expect(mobilePixelRatio(detail, 390, 844, 2)).toBe(2);
    const ratio = mobilePixelRatio(detail, 1024, 1366, 3);
    expect(ratio).toBe(mobilePixelRatio(detail, 1366, 1024, 3));
    expect(ratio ** 2 * 1024 * 1366).toBeCloseTo(2_250_000);
  });

  it('leaves desktop detail to the existing renderer and only signals sustained slow frames', () => {
    const { quality, frames } = clock(false);
    expect(quality.detail).toBeUndefined();
    expect(frames(600, 16)).toEqual([]);
    expect(frames(20, 50)).toEqual([]);
    expect(frames(20, 50)).toEqual(['lower']);
  });
});
