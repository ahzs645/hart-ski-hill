import { describe, expect, it } from 'vitest';
import { breezeAt } from './breeze';

const minutes = Array.from({ length: 6000 }, (_, i) => breezeAt(i / 10, 'snow'));

describe('the breeze', () => {
  it('is the same at the same moment, so a replay has the wind of the run', () => {
    expect(breezeAt(83.2, 'clear')).toEqual(breezeAt(83.2, 'clear'));
  });
  it('lulls more than it gusts, and does both within ten minutes', () => {
    const gusty = minutes.filter(({ gust }) => gust > 0.6).length / minutes.length;
    const still = minutes.filter(({ gust }) => gust < 0.1).length / minutes.length;
    expect(gusty).toBeGreaterThan(0.03);
    expect(gusty).toBeLessThan(still);
  });
  it('never jumps between two frames', () => {
    for (let i = 1; i < minutes.length; i++)
      expect(Math.hypot(minutes[i].x - minutes[i - 1].x, minutes[i].z - minutes[i - 1].z)).toBeLessThan(0.6);
  });
  it('blows harder in a snowfall than under a clear sky', () => {
    const fastest = (weather: 'clear' | 'snow') =>
      Math.max(...minutes.map((_, i) => { const b = breezeAt(i / 10, weather); return Math.hypot(b.x, b.z); }));
    expect(fastest('snow')).toBeGreaterThan(fastest('clear') * 1.5);
  });
});
