import { describe, expect, it } from 'vitest';
import type { Gear } from './figure/pose';
import { FirstPerson, HEAD_LENS, headLens, nod } from './firstPerson';
import type { RiderPose } from './rideRenderer';

const on = (change: Partial<RiderPose> = {}, steep = 0.3): RiderPose => {
  const long = Math.hypot(1, steep);
  return {
    x: 0, y: 100, z: 0, heading: 0, normal: { x: 0, y: 1 / long, z: steep / long }, speed: 12, climb: -12 * steep, lean: 0, tuck: 0,
    windup: 0, slide: 0, plough: 0, backwards: false, spin: 0, push: 0, fallen: false, grounded: true, grabbing: false, wing: false,
    suit: false, lying: false, onLift: false, weight: 1, landed: 9, impact: 0, fromHead: true, ...change,
  };
};
const after = (head: FirstPerson, seconds: number, pose: (t: number) => RiderPose) => {
  let seen = head.step(pose(0), 0);
  for (let t = 0; t < seconds; t += 1 / 60) seen = head.step(pose(t), 1 / 60);
  return seen;
};
const pitch = ({ eye, target }: ReturnType<FirstPerson['step']>) => Math.atan2(target.y - eye.y, Math.hypot(target.x - eye.x, target.z - eye.z));

describe.each<Gear>(['board', 'skis'])('the first-person view (%s)', (gear) => {
  it('is from where a head is, lower in a tuck and in deep snow', () => {
    const up = after(new FirstPerson(gear), 1, () => on());
    expect(up.eye.y - 100).toBeGreaterThan(1.2);
    expect(up.eye.y - 100).toBeLessThan(1.95);
    expect(after(new FirstPerson(gear), 1, () => on({ tuck: 1 })).eye.y).toBeLessThan(up.eye.y - 0.15);
    expect(after(new FirstPerson(gear), 1, () => on({ sunk: 0.3 })).eye.y).toBeCloseTo(up.eye.y - 0.3, 1);
  });

  it('leans over with the turn, late, and looks ahead into it', () => {
    const head = new FirstPerson(gear);
    head.step(on(), 0);
    const first = head.step(on({ lean: 1, bite: 1 }), 1 / 60);
    const later = after(head, 1.5, () => on({ lean: 1, bite: 1 }));
    expect(first.rollDegrees).toBeLessThan(2);
    expect(later.rollDegrees).toBeGreaterThan(8);
    // To the right with +z ahead is towards -x.
    expect(later.target.x - later.eye.x).toBeLessThan(-0.8);
    expect(after(new FirstPerson(gear), 1.5, () => on({ lean: -1, bite: -1 })).rollDegrees).toBeLessThan(-8);
  });

  it('follows the slope down', () => {
    expect(pitch(after(new FirstPerson(gear), 1, () => on({}, 0.6)))).toBeLessThan(pitch(after(new FirstPerson(gear), 1, () => on({}, 0.1))) - 0.2);
  });

  it('looks further out in an upright picture, through a wider lens', () => {
    const seen = (aspect: number) => {
      const head = new FirstPerson(gear);
      let view = head.step(on(), 0, aspect);
      for (let i = 0; i < 60; i++) view = head.step(on(), 1 / 60, aspect);
      return pitch(view);
    };
    expect(seen(0.46)).toBeGreaterThan(seen(1.6) + 0.1);
    expect(seen(0.46)).toBeLessThan(0);
    expect(headLens(1.6)).toBe(HEAD_LENS);
    expect(headLens(0.46)).toBeGreaterThan(HEAD_LENS + 10);
  });

  it('nods at a hard landing, and stays level and still for somebody who asks for less motion', () => {
    const landed = (calm: boolean) => {
      const head = new FirstPerson(gear, calm);
      const before = pitch(after(head, 1, () => on()));
      let most = 0;
      for (let t = 0; t < 0.6; t += 1 / 60) most = Math.min(most, pitch(head.step(on({ impact: 8, landed: t, lean: 0.8 }), 1 / 60)) - before);
      return { most, roll: head.step(on({ impact: 8, landed: 0.6, lean: 0.8 }), 1 / 60).rollDegrees };
    };
    expect(landed(false).most).toBeLessThan(-0.08);
    expect(landed(true).most).toBeGreaterThan(-0.03);
    expect(landed(true).roll).toBe(0);
  });
});

it('a nod goes down, a little back, and ends', () => {
  const at = (t: number) => nod(8, t);
  expect(Math.max(...[0.1, 0.15, 0.2].map(at))).toBeGreaterThan(0.8);
  expect(at(0.55)).toBeLessThan(0);
  expect(at(2)).toBe(0);
  expect(nod(1, 0.15)).toBe(0);
});
