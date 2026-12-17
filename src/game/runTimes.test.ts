import { describe, expect, it } from 'vitest';
import { browserTimes, placeDown, RunClock, type RunBest, type TimeStore } from './runTimes';

const straight = { id: 'a', name: 'Straight', halfWidthM: 6, local: [{ x: 0, z: 0 }, { x: 0, z: 100 }, { x: 0, z: 200 }] };
const fork = { id: 'b', name: 'Fork', halfWidthM: 6, local: [{ x: 0, z: 0 }, { x: 0, z: 60 }, { x: 120, z: 160 }] };

function memory(): TimeStore {
  const all = new Map<string, RunBest>();
  return { get: (id, gear) => all.get(id + gear) ?? null, put: (id, gear, best) => void all.set(id + gear, best) };
}

/** Rides down the middle of the straight run at a steady speed. */
function ride(clock: RunClock, speed: number, { from = 1, to = 205, x = (_z: number): number => 0, fair = true } = {}) {
  const done = [];
  for (let z = from; z < to; z += speed / 60) done.push(...clock.step(1 / 60, { x: x(z), z }, speed, 'board', fair));
  return done;
}

describe('times on the runs', () => {
  it('times a run from its top to its bottom, and keeps the best', () => {
    const store = memory();
    const clock = new RunClock([straight, fork], store);
    const [slow, ...rest] = ride(clock, 10);
    expect(rest).toEqual([]);
    expect(slow.run.id).toBe('a');
    // 189 m of it between the gate and the line.
    expect(slow.seconds).toBeCloseTo(18.9, 0);
    expect(slow.best).toBe(true);
    expect(slow.before).toBeNull();
    expect(slow.splits[0]).toBeCloseTo(4.7, 0);
    expect(slow.topKmh).toBeCloseTo(36, 5);
    clock.stop();
    const [fast] = ride(clock, 20);
    expect(fast.best).toBe(true);
    expect(fast.before?.seconds).toBeCloseTo(slow.seconds, 1);
    clock.stop();
    expect(ride(clock, 15)[0].best).toBe(false);
    expect(store.get('a', 'board')?.seconds).toBeCloseTo(fast.seconds, 1);
    expect(store.get('a', 'skis')).toBeNull();
  });

  it('shows how far behind or ahead of the best the rider is', () => {
    const clock = new RunClock([straight], memory());
    ride(clock, 10);
    clock.stop();
    ride(clock, 20, { to: 100 });
    const now = clock.underWay('board')!;
    expect(now.share).toBeCloseTo(0.5, 1);
    expect(now.gap!).toBeCloseTo(-4.85, 0);
    // The best would be half as far down by now.
    expect(now.bestShare!).toBeCloseTo(0.26, 1);
  });

  it('gives up a run left for good, one joined half-way, and one the rider is taken off', () => {
    const clock = new RunClock([straight], memory());
    expect(ride(clock, 12, { x: (z) => (z > 60 ? 80 : 0) })).toEqual([]);
    expect(clock.underWay('board')).toBeNull();
    clock.stop();
    expect(ride(clock, 12, { from: 40 })).toEqual([]);
    clock.stop();
    // Wide of the edge for a moment, and back: still timed.
    expect(ride(clock, 12, { x: (z) => (z > 60 && z < 80 ? 18 : 0) })).toHaveLength(1);
  });

  it('keeps no best from a ride that is not fair', () => {
    const store = memory();
    const [done] = ride(new RunClock([straight], store), 25, { fair: false });
    expect(done.best).toBe(false);
    expect(store.get('a', 'board')).toBeNull();
  });

  it('reads bests back, and starts afresh from what it cannot read', () => {
    const kept = new Map<string, string>();
    const storage = () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }) as Storage;
    const best = { seconds: 20, marks: Array.from({ length: 21 }, (_, i) => i), day: '2026-12-17' };
    browserTimes('hart', storage).put('a', 'skis', best);
    expect(browserTimes('hart', storage).get('a', 'skis')).toEqual(best);
    expect(browserTimes('revelstoke', storage).get('a', 'skis')).toBeNull();
    kept.set('hart-ski-times:hart', '{"a":{"skis":{"seconds":-1}}}');
    expect(browserTimes('hart', storage).get('a', 'skis')).toBeNull();
    kept.set('hart-ski-times:hart', 'no');
    expect(browserTimes('hart', storage).get('a', 'skis')).toBeNull();
  });

  it('finds a place a share of the way down', () => {
    expect(placeDown(straight.local, 0.75)).toEqual({ x: 0, z: 150 });
    expect(placeDown(straight.local, 2)).toEqual({ x: 0, z: 200 });
  });
});
