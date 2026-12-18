import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import type { RiderPose } from '../rideRenderer';
import { Figure } from './figure';
import { ANKLE_M, HALF_WAIST_M, STANCE } from './gear';
import { landing, Motion, Springs } from './motion';
import { poseOf, STILL, type Gear, type Pose, type Posed } from './pose';
import { LEN } from './skeleton';

const ride: Omit<RiderPose, 'normal'> = {
  x: 0, y: 0, z: 0, heading: 0, speed: 12, climb: -2, lean: 0, tuck: 0, windup: 0, slide: 0, plough: 0, backwards: false, spin: 0,
  push: 0, fallen: false, grounded: true, grabbing: false, wing: false, suit: false, lying: false, onLift: false,
};
const aloft = { grounded: false, airTime: 0.6, airLeft: 0.8 };
const STATES: Record<string, Partial<RiderPose>> = {
  standing: { speed: 0 }, riding: {}, 'hard right': { lean: 1, deep: 1 }, 'hard left': { lean: -1, deep: 1 }, tucked: { tuck: 1 },
  'stopping left': { slide: 1 }, 'stopping right': { slide: -1 }, plough: { plough: 1 }, 'wound up': { windup: 1 }, airborne: aloft,
  grabbing: { ...aloft, grabbing: true }, spinning: { ...aloft, spin: 2 }, landing: { impact: 12, landed: 0.1 },
  planting: { pole: 1, poled: 0.1 }, reaching: { push: 0.05, speed: 2 }, pushing: { push: 0.4, speed: 2 }, rail: { onRail: true },
  switch: { backwards: true }, lying: { lying: true, speed: 0 }, down: { fallen: true, down: 1.3 }, rising: { fallen: true, down: 0.2, speed: 1 },
  lift: { onLift: true }, seated: { onLift: true, seat: { kind: 'chair', lift: 0, carrier: 0, bar: 1 } }, wing: { wing: true, grounded: false }, suit: { suit: true, grounded: false },
  'bank and flare': { ...aloft, wing: true, lean: 1, pitch: 1 }, dive: { ...aloft, wing: true, pitch: -1 },
};
const GEARS: Gear[] = ['skis', 'board'];
const at = (gear: Gear, state: Partial<RiderPose>): Pose => new Motion().step(gear, { ...ride, ...state }, 0);
const every = (check: (posed: Posed, gear: Gear, name: string) => void) => {
  for (const gear of GEARS) for (const [name, state] of Object.entries(STATES)) check(poseOf(gear, at(gear, state)), gear, name);
};

describe('the rider’s body', () => {
  it('stands as tall as an adult, with an adult’s proportions', () => {
    const { joints } = poseOf('skis', STILL);
    const crown = joints.head.p.y + LEN.head;
    expect(crown - ANKLE_M.skis + LEN.foot).toBeGreaterThan(1.66);
    expect(crown - ANKLE_M.skis + LEN.foot).toBeLessThan(1.8);
    const leg = LEN.thigh + LEN.shin + LEN.foot;
    expect(leg / 1.76).toBeGreaterThan(0.47);
    expect(leg / 1.76).toBeLessThan(0.56);
    expect((LEN.upperArm + LEN.foreArm) / (LEN.thigh + LEN.shin)).toBeGreaterThan(0.6);
  });

  it('keeps every limb at its length, whatever it does', () => {
    every(({ joints: j }, gear, name) => {
      for (let i = 0; i < 2; i++) {
        const lengths = [
          j.hips[i].distanceTo(j.knees[i].joint), j.knees[i].joint.distanceTo(j.ankles[i]),
          j.shoulders[i].distanceTo(j.elbows[i].joint), j.elbows[i].joint.distanceTo(j.wrists[i]),
        ];
        [LEN.thigh, LEN.shin, LEN.upperArm, LEN.foreArm].forEach((whole, k) => expect(lengths[k], `${gear} ${name} ${k}`).toBeCloseTo(whole, 2));
      }
    });
  });

  it('keeps the feet on what they stand on', () => {
    every(({ joints: j, board, skis }, gear, name) => {
      for (let i = 0; i < 2; i++) {
        if (gear === 'board' && i === 1 && (name === 'reaching' || name === 'pushing')) continue;
        const under = gear === 'skis' ? skis[i] : board;
        const foot = new Vector3(0, ANKLE_M[gear], gear === 'board' ? (i ? -STANCE.half : STANCE.half) : 0).applyQuaternion(under.q).add(under.p);
        expect(foot.distanceTo(j.ankles[i]), `${gear} ${name} ${i}`).toBeLessThan(0.005);
      }
    });
  });

  it('rides with the gear on the snow: its lower edge at the surface', () => {
    for (const gear of GEARS)
      for (const name of ['standing', 'riding', 'hard right', 'hard left', 'tucked', 'stopping left', 'stopping right', 'landing']) {
        const { board, skis } = poseOf(gear, at(gear, STATES[name]));
        for (const { p, q } of gear === 'skis' ? skis : [board]) {
          const low = Math.min(...[1, -1].map((s) => new Vector3(s * HALF_WAIST_M[gear], 0, 0).applyQuaternion(q).add(p).y));
          expect(Math.abs(low), `${gear} ${name}`).toBeLessThan(0.02);
        }
      }
  });

  it('keeps hips, hands and head out of the snow', () => {
    every(({ joints: j }, gear, name) => {
      for (const p of [j.pelvis.p, j.chest.p, j.head.p, ...j.wrists, ...j.elbows.map((e) => e.joint), ...j.knees.map((k) => k.joint)])
        expect(p.y, `${gear} ${name}`).toBeGreaterThan(0.02);
    });
  });

  it('mirrors a skier’s turns, and holds a board’s two edges differently', () => {
    const [right, left] = [1, -1].map((lean) => poseOf('skis', at('skis', { lean })).joints);
    expect(left.pelvis.p.x).toBeCloseTo(-right.pelvis.p.x, 4);
    expect(left.pelvis.p.y).toBeCloseTo(right.pelvis.p.y, 4);
    expect(left.wrists[0].x).toBeCloseTo(-right.wrists[1].x, 2);
    expect(right.pelvis.p.x).toBeLessThan(-0.4);
    const [toe, heel] = [1, -1].map((lean) => poseOf('board', at('board', { lean })).joints);
    // Over the toes the knees are in front of straighter hips; on the heels the rider sits.
    expect(toe.pelvis.p.y).toBeGreaterThan(heel.pelvis.p.y + 0.05);
    // A skier faces down the run, a snowboarder across it.
    const front = (posed: typeof toe) => new Vector3(0, 0, 1).applyQuaternion(posed.chest.q);
    expect(front(poseOf('skis', at('skis', {})).joints).z).toBeGreaterThan(0.7);
    expect(front(poseOf('board', at('board', {})).joints).x).toBeLessThan(-0.7);
  });

  it('bends its clothes in every state without a broken vertex', () => {
    const figure = new Figure();
    for (const gear of GEARS) {
      figure.setGear(gear);
      for (const state of Object.values(STATES)) {
        figure.wear(at(gear, state));
        const { position, normal } = figure.body.geometry.attributes;
        expect((position.array as Float32Array).every((v) => Number.isFinite(v) && Math.abs(v) < 3)).toBe(true);
        expect((normal.array as Float32Array).every(Number.isFinite)).toBe(true);
      }
    }
  });
});

describe('the rider’s movement', () => {
  it('arrives without overshooting, and comes to the same place at any frame rate', () => {
    const run = (dt: number) => {
      const springs = new Springs();
      springs.to('x', 0, 10, 0);
      let most = 0;
      let x = 0;
      for (let t = 0; t < 0.5 - 1e-9; t += dt) most = Math.max(most, (x = springs.to('x', 1, 10, dt)));
      return { x, most };
    };
    expect(run(1 / 120).most).toBeLessThan(1);
    expect(run(1 / 120).x).toBeCloseTo(run(1 / 30).x, 6);
  });

  it('folds deeper for a harder landing, at once, and slowly comes up again', () => {
    expect(landing(0.5, 0.1)).toBe(0);
    expect(landing(8, 0.11)).toBeGreaterThan(landing(3, 0.11) * 1.4);
    expect(landing(8, 0.05)).toBeGreaterThan(landing(8, 0.45));
    expect(landing(8, 2)).toBeLessThan(0.02);
  });

  it('is the same again for the same ride', () => {
    const go = () => {
      const motion = new Motion();
      let last = motion.step('skis', ride, 0);
      for (let i = 1; i < 200; i++) last = motion.step('skis', { ...ride, lean: Math.sin(i / 20), speed: i < 100 ? 12 : 0 }, 1 / 60);
      return last;
    };
    expect(go()).toEqual(go());
  });

  it('never jumps: from any state to any other, no joint moves faster than a person could', () => {
    const marks = ({ joints: j }: Posed) => [...j.wrists, ...j.ankles, j.head.p, j.pelvis.p, ...[...j.knees, ...j.elbows].map(({ joint }) => joint)];
    for (const gear of GEARS) {
      const motion = new Motion();
      // The ride eases these itself.
      const eased = { lean: 0, slide: 0, plough: 0, tuck: 0, deep: 0 };
      let from = marks(poseOf(gear, motion.step(gear, ride, 0)));
      for (const [name, state] of Object.entries(STATES)) {
        for (let i = 0; i < 60; i++) {
          for (const key of Object.keys(eased) as (keyof typeof eased)[]) {
            eased[key] += Math.max(-0.13, Math.min(0.13, (state[key] ?? 0) - eased[key]));
          }
          // What has just happened is counted from now.
          const since = { ...(state.landed && { landed: i / 60 }), ...(state.poled && { poled: i / 60 }), ...(state.push && { push: ((i + 1) / 60 / 0.9) % 1 }) };
          const to = marks(poseOf(gear, motion.step(gear, { ...ride, ...state, ...eased, ...since }, 1 / 60)));
          const moved = Math.max(...to.map((p, k) => p.distanceTo(from[k])));
          expect(moved, `${gear} into ${name}, frame ${i}`).toBeLessThan(0.28);
          from = to;
        }
      }
    }
  });
});
