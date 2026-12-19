import { describe, expect, it } from 'vitest';
import { PhotoCamera } from './photoCamera';
import { besideTheRun, Recording, type Moment } from './recording';

const FELT = { airTime: 0, airLeft: 0, impact: 0, landed: 9, pole: 0, poled: 9, brush: 0, brushed: 9 };
/** Round a bend of 10 m at 10 m/s. */
const moment = (clock: number): Moment => ({
  clock, x: 10 * Math.sin(clock), y: 100 - clock, z: 10 * Math.cos(clock), vx: 10 * Math.cos(clock), vy: -1, vz: -10 * Math.sin(clock),
  heading: 0, turned: 0, slide: 0, plough: 0, push: 0, down: 0, lean: 0, tuck: 0, grounded: true, backwards: false,
  grabbing: false, wing: false, pitch: 0, suit: false, windup: 0, bite: 0, deep: 0, weight: 1, onRail: false, felt: FELT,
});

describe('the ride recorded', () => {
  it('keeps the same sideways contact through slow motion even when the rider fell', () => {
    const recording = new Recording();
    const touchdown = { impact: 4, airTime: .8, across: -11 };
    recording.add(0, () => ({ ...moment(0), grounded: false }));
    for (const t of [0.1, 0.2]) recording.add(t, () => ({ ...moment(t), down: 1, felt: { ...FELT, touchdown } }));
    expect(recording.at(.09)!.felt.touchdown).toBeUndefined();
    expect(recording.at(.1)!.felt.touchdown).toBe(touchdown);
    expect(recording.at(.15)!.felt.touchdown).toBe(touchdown);
  });

  it('eases the wing pitch and keeps one contact per trunk strike', () => {
    const recording = new Recording();
    const tree = { impact: 12, side: -0.3, bare: false };
    recording.add(0, () => ({ ...moment(0), wing: true, pitch: -1 }));
    for (const t of [0.1, 0.2]) recording.add(t, () => ({ ...moment(t), wing: true, pitch: 1, felt: { ...FELT, tree } }));
    expect(recording.at(0.05)!.pitch).toBeCloseTo(0);
    expect(recording.at(0.05)!.felt.tree).toBeUndefined();
    expect(recording.at(0.1)!.felt.tree).toBe(tree);
    expect(recording.at(0.15)!.felt.tree).toBe(tree);
  });

  it('keeps 24 moments a second, for five minutes, and finds any time between them on the curve', () => {
    const recording = new Recording();
    for (let t = 0; t < 400; t += 1 / 60) recording.add(t, () => moment(t));
    expect(recording.end - recording.start).toBeGreaterThan(299);
    expect(recording.end - recording.start).toBeLessThan(312);
    expect(recording.count).toBeLessThan(312 * 24);
    for (const t of [350.013, 360.02, 399.5]) {
      const at = recording.at(t)!;
      expect(at.clock).toBeCloseTo(t, 6);
      expect(Math.hypot(at.x - 10 * Math.sin(t), at.z - 10 * Math.cos(t))).toBeLessThan(1e-4);
    }
    expect(recording.at(-5)!.clock).toBe(recording.start);
    expect(recording.at(1e6)!.clock).toBe(recording.end);
  });

  it('does not slide between two places the rider was put', () => {
    const recording = new Recording();
    recording.add(0, () => moment(0));
    recording.add(1, () => ({ ...moment(1), x: 500 }));
    expect(recording.at(0.9)!.x).toBe(0);
  });

  it('films from beside the run: still for a while, out of the trees, above the snow, with the rider in view', () => {
    const recording = new Recording();
    for (let t = 0; t < 20; t += 1 / 24) recording.add(t, () => ({ ...moment(t), x: t * 10, z: 0, vx: 10, vz: 0 }));
    const ground = { open: (_x: number, z: number) => z <= 1, snowAt: () => 96 };
    const a = besideTheRun(recording, 1, ground)!;
    const b = besideTheRun(recording, 3.5, ground)!;
    const c = besideTheRun(recording, 6, ground)!;
    expect(a.eye).toEqual(b.eye);
    expect(c.eye).not.toEqual(a.eye);
    for (const { eye } of [a, c]) {
      expect(eye.z).toBeLessThan(0);
      expect(eye.y).toBeGreaterThan(96.5);
    }
    expect(a.target.x).toBeCloseTo(10, 1);
    // Further off, a longer lens.
    expect(a.fovDegrees).toBeLessThan(b.fovDegrees);
  });
});

describe('the photograph’s camera', () => {
  const snow = () => 0;
  it('opens on the view there was, and goes round the rider', () => {
    const camera = new PhotoCamera({ x: 5, y: 10, z: 5 }, { x: 5, y: 12, z: 1 }, 58);
    const { eye, target } = camera.view(snow);
    expect([eye.x, eye.y, eye.z].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([5, 12, 1]);
    expect(target).toEqual({ x: 5, y: 11, z: 5 });
    const away = camera.away;
    camera.turn(300, 0);
    const turned = camera.view(snow).eye;
    expect(Math.hypot(turned.x - 5, turned.y - 11, turned.z - 5)).toBeCloseTo(away, 6);
  });

  it('moves as the camera sees it, not far from the rider, and stays out of the snow', () => {
    const camera = new PhotoCamera({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: -5 }, 58);
    camera.move(0, 2, 0);
    expect(camera.centre.z).toBeCloseTo(2, 6);
    camera.move(1, 0, 0);
    // Looking along +z (south) with x east, right is west.
    expect(camera.centre.x).toBeCloseTo(-1, 6);
    camera.move(0, 1000, 0);
    expect(camera.centre.z).toBe(80);
    camera.turn(0, -5000);
    expect(camera.view(snow).eye.y).toBeGreaterThanOrEqual(0.25);
    camera.lens(500);
    expect(camera.fovDegrees).toBe(90);
  });
});
