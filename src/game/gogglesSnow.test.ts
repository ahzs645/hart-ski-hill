import { describe, expect, it } from 'vitest';
import { GogglesSnow } from './gogglesSnow';
import { seeded } from './seeded.fixture';

const melted = (snow: GogglesSnow, seconds: number, speed = 8) => {
  for (let t = 0; t < seconds; t += 1 / 60) snow.step(1 / 60, speed);
};

describe('snow on the goggles', () => {
  it('covers more the harder the hit, less in the middle, and never more than it keeps', () => {
    const area = (hard: number) => {
      const snow = new GogglesSnow(seeded(3));
      snow.hit(hard);
      return snow.flecks.reduce((sum, f) => sum + f.size ** 2, 0);
    };
    expect(area(1)).toBeGreaterThan(area(0.2) * 4);
    const snow = new GogglesSnow(seeded(5));
    for (let i = 0; i < 20; i++) snow.hit(1);
    expect(snow.flecks.length).toBeLessThanOrEqual(90);
    const middle = snow.flecks.filter((f) => Math.abs(f.x - 0.5) < 0.18).length;
    expect(middle / snow.flecks.length).toBeLessThan(0.3);
  });

  it('melts to water, runs down and is gone in a few seconds', () => {
    const snow = new GogglesSnow(seeded(7));
    snow.hit(1);
    const first = snow.flecks.map((f) => ({ f, y: f.y }));
    melted(snow, 2.5);
    expect(snow.flecks.length).toBeGreaterThan(0);
    expect(first.every(({ f, y }) => f.y >= y)).toBe(true);
    expect(first.some(({ f, y }) => f.y > y)).toBe(true);
    melted(snow, 5);
    expect(snow.flecks).toEqual([]);
  });
});
