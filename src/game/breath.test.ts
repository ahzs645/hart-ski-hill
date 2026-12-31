import { describe, expect, it } from 'vitest';
import { asked, Breathing, type Working } from './breath';

const still: Working = { speed: 0, weight: 1, bite: 0, deep: 0, tuck: 0, push: false, aloft: false, resting: false };
const carving: Working = { ...still, speed: 17, weight: 1.8, bite: 0.9, deep: 0.8 };

function breathe(breathing: Breathing, seconds: number, work: Working) {
  const heard: { at: number; kind: string; hard: number }[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) {
    const b = breathing.step(1 / 60, work);
    if (b) heard.push({ at: t, ...b });
  }
  return heard;
}

describe('breathing', () => {
  it('asks more of a hard turn or a push than of standing, and next to nothing on a lift', () => {
    expect(asked(carving)).toBeGreaterThan(asked({ ...still, speed: 17 }) + 0.3);
    expect(asked({ ...still, push: true })).toBeGreaterThan(0.7);
    expect(asked({ ...carving, resting: true })).toBeLessThan(asked(still));
  });

  it('goes in and out by turns, quicker and harder the longer the work lasts, and settles again', () => {
    const b = new Breathing();
    const slow = breathe(b, 20, still);
    slow.forEach((x, i) => expect(x.kind).toBe(i % 2 ? 'out' : 'in'));
    const work = breathe(b, 40, carving);
    expect(work.length / 40).toBeGreaterThan((slow.length / 20) * 1.8);
    expect(work.at(-1)!.hard).toBeGreaterThan(slow.at(-1)!.hard + 0.4);
    breathe(b, 60, still);
    expect(b.effort).toBeLessThan(0.2);
  });

  it('is held in the air and let go at the landing', () => {
    const b = new Breathing();
    breathe(b, 6, carving);
    expect(breathe(b, 1.5, { ...carving, aloft: true })).toEqual([]);
    expect(b.step(1 / 60, carving)?.kind).toBe('puff');
    // A hop is not worth holding it for.
    breathe(b, 3, carving);
    breathe(b, 0.2, { ...carving, aloft: true });
    expect(b.step(1 / 60, carving)?.kind).not.toBe('puff');
  });
});
