import { describe, expect, it } from 'vitest';
import { floats, PowderSink, SINK_M, type Sinking } from './powderSink';

const deep: Sinking = { powder: 1, speed: 0, board: false, weight: 1, on: true, impact: 0, landed: 9 };

describe('sinking into powder', () => {
  it('is deepest standing still and floats with speed, a board higher than skis', () => {
    expect(floats(0)).toBe(SINK_M);
    for (let v = 1; v < 30; v++) expect(floats(v)).toBeLessThanOrEqual(floats(v - 1));
    expect(floats(30)).toBeGreaterThan(0.05);
    const at = (s: Partial<Sinking>) => new PowderSink().step({ ...deep, ...s }, 0);
    expect(at({ board: true })).toBeLessThan(at({}));
    expect(at({ weight: 1.8 })).toBeGreaterThan(at({}));
  });

  it('never happens on a groomed run, in the air, or up out of the snow', () => {
    const at = (s: Partial<Sinking>) => new PowderSink().step({ ...deep, ...s }, 0);
    expect(at({ powder: 0 })).toBe(0);
    expect(at({ on: false })).toBe(0);
    const sink = new PowderSink();
    for (let i = 0; i < 300; i++) expect(sink.step({ ...deep, weight: Math.sin(i) * 3, on: i % 40 < 20 }, 1 / 60)).toBeGreaterThanOrEqual(0);
  });

  it('goes further down at a landing and comes back up', () => {
    const sink = new PowderSink();
    const rides = { ...deep, speed: 12 };
    const before = sink.step(rides, 0);
    let most = 0;
    let last = 0;
    for (let t = 0; t < 2.5; t += 1 / 60) most = Math.max(most, (last = sink.step({ ...rides, impact: 8, landed: t }, 1 / 60)));
    expect(most).toBeGreaterThan(before + 0.08);
    expect(last).toBeCloseTo(before, 2);
  });
});
