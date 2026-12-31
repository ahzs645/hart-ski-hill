/**
 * How a skier and a snowboarder hold themselves: a handful of numbers in, every joint out.
 *
 * A stance says where the hips, the feet and the hands are and how the trunk and head are turned; the
 * knees and elbows follow from it (`bendLeg`, `bendLimb`), so limbs keep their length whatever is asked.
 * Skis and board have a stance each; a fall, a rest, a grab, the wing and the suit are stances those
 * run into. Frame: the snow at y = 0, z along the gear, x to the rider's left. Positive leans go right:
 * the toe side of a board ridden left foot first.
 *
 * Where the hips sit over a flexed boot follows Cold Smoke's `solve` (src/08_skier.js) and the line of
 * balance on a board's edge its first board solver (src/08a_board.js, lines 1-136), Copyright (c) 2026
 * Huisky, MIT licence: see NOTICE.md. The stances themselves are this rider's own.
 */

import * as THREE from 'three';
import { ANKLE_M, HALF_WAIST_M, POLE_M, poleReach, STANCE } from './gear';
import { bendLeg, bendLimb, clamp, facing, LEN, mix, smooth, turned, vec, type Frame, type Joints } from './skeleton';

export type Gear = 'board' | 'skis';

/** Everything a pose is made from. Shares run 0 to 1, sides -1 to 1 with the right (a board's toes) positive. */
export interface Pose {
  /** The body over its edges. */
  lean: number;
  /** The gear on them, which comes a moment later. */
  bite: number;
  /** Edges driven over inside a turn: lower and further in. */
  deep: number;
  /** Gear turned across the travel: positive when the nose is to the left. */
  skid: number;
  plough: number;
  tuck: number;
  /** How far the legs are folded: 0 standing, 1 as deep as they go. */
  crouch: number;
  /** Wound up for a jump. */
  load: number;
  /** Legs drawn long, for the top of a jump or to meet the snow. */
  reach: number;
  air: number;
  grab: number;
  /** Turning in the air, positive to the left. */
  twirl: number;
  /** Where the eyes are, off the way the gear points, radians to the left. */
  look: number;
  /** Riding tail first. */
  switched: number;
  rail: number;
  push: number;
  stroke: number;
  /** A pole reaching for the snow: the right one positive. */
  plant: number;
  ease: number;
  breath: number;
  /** Weight over the right foot. */
  shift: number;
  lift: number;
  /** Sat in a chair or a cabin, the gear hanging. */
  sit: number;
  wing: number;
  pitch: number;
  suit: number;
  lie: number;
  fall: number;
  /** Pushing up off the snow after a fall. */
  rise: number;
  /** Seen from the rider's own eyes: the hands are carried where the picture can hold them, and come up into it. */
  own: number;
}

export const STILL: Pose = {
  lean: 0, bite: 0, deep: 0, skid: 0, plough: 0, tuck: 0, crouch: 0.05, load: 0, reach: 0, air: 0, grab: 0, twirl: 0, look: 0, switched: 0,
  rail: 0, push: 0, stroke: 0, plant: 0, ease: 0, breath: 0, shift: 0, lift: 0, sit: 0, wing: 0, pitch: 0, suit: 0, lie: 0, fall: 0, rise: 0, own: 0,
};

type Turn = [yaw: number, pitch: number, roll: number];

interface Stance {
  pelvis: THREE.Vector3;
  hips: Turn;
  chest: Turn;
  head: Turn;
  /** The bottom of each foot's gear, and its way round. */
  feet: Frame[];
  hands: THREE.Vector3[];
  /** From each fist down its pole. */
  poles: THREE.Vector3[];
  elbows: THREE.Vector3[];
}

export interface Posed {
  joints: Joints;
  /** The board, or a ski for each foot. */
  board: Frame;
  skis: Frame[];
  poles: Frame[];
  /** How far each joint is bent, 0 to 1, for the creases of the clothes (`CREASE`). */
  bent: Float32Array;
}

const QUARTER = Math.PI / 2;
const SIDES = [1, -1] as const;
const LEG = LEN.thigh + LEN.shin;

function blend(a: Stance, b: Stance, t: number): Stance {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const turn = (p: Turn, q: Turn): Turn => [mix(p[0], q[0], t), mix(p[1], q[1], t), mix(p[2], q[2], t)];
  return {
    pelvis: a.pelvis.clone().lerp(b.pelvis, t),
    hips: turn(a.hips, b.hips),
    chest: turn(a.chest, b.chest),
    head: turn(a.head, b.head),
    feet: a.feet.map((f, i) => ({ p: f.p.clone().lerp(b.feet[i].p, t), q: f.q.clone().slerp(b.feet[i].q, t) })),
    hands: a.hands.map((h, i) => h.clone().lerp(b.hands[i], t)),
    poles: a.poles.map((d, i) => d.clone().lerp(b.poles[i], t).normalize()),
    elbows: a.elbows.map((d, i) => d.clone().lerp(b.elbows[i], t)),
  };
}

/** Chest, collar and shoulders over the hips. */
function trunkOf({ pelvis, hips, chest }: Pick<Stance, 'pelvis' | 'hips' | 'chest'>) {
  const top = turned(...chest);
  const waist = turned(mix(hips[0], chest[0], 0.5), mix(hips[1], chest[1], 0.45), mix(hips[2], chest[2], 0.45));
  const chestAt = pelvis.clone().add(vec(0, LEN.spine, 0).applyQuaternion(waist));
  const neck = chestAt.clone().add(vec(0, LEN.chest, 0).applyQuaternion(top));
  const shoulders = SIDES.map((s) => neck.clone().add(vec(s * LEN.shoulderW, -LEN.shoulderD, 0).applyQuaternion(top)));
  return { top, chestAt, neck, shoulders };
}

/** How far the body is laid over and how far the gear is on edge, radians to the right, and how much of the speed goes sideways. */
function tilt(p: Pose) {
  const across = Math.min(1, Math.abs(p.skid));
  const most = 0.74 + 0.13 * p.deep;
  const lay = (lean: number) => (lean * most * (1 - across) - p.skid * 0.46) * (1 - 0.6 * p.air);
  return { across, over: lay(p.lean), edge: lay(p.bite) * 1.08 };
}

// ---- on skis ----

function onSkis(p: Pose): Stance {
  const { across, over, edge } = tilt(p);
  const lean = over / 0.74;
  const hard = Math.abs(lean);
  const fold = clamp(p.crouch + 0.42 * p.load + 0.14 * p.deep, 0, 1);

  // Feet side by side under the hips, a little wider on edge; the inside ski leads.
  const raise = p.air * (0.05 + 0.3 * Math.max(0, p.crouch - 0.3)) * (1 - p.reach) + 0.1 * p.grab;
  const feet = SIDES.map((s, i) => {
    const roll = edge * (i === (over > 0 ? 1 : 0) ? 0.94 : 1) + s * 0.27 * p.plough;
    const lead = -s * lean * 0.075 * (1 - across) - s * 0.05 * p.skid + 0.03 * p.twirl * s;
    const yaw = -s * 0.4 * p.plough + s * 0.02;
    const wide = 0.148 + 0.028 * hard + 0.17 * p.plough + 0.02 * p.air - 0.02 * p.tuck;
    return {
      p: vec(s * wide, HALF_WAIST_M.skis * Math.abs(Math.sin(roll)) + raise, lead - 0.05 * p.plough),
      q: turned(yaw, -0.12 * p.air * (1 - p.reach) + 0.3 * p.grab, roll),
    };
  });

  // The trunk folds at the hips; the chest stays quieter and nearer upright than the legs.
  const hinge = 0.3 + 0.42 * fold + 0.5 * p.tuck + 0.12 * p.load - 0.14 * p.reach * (1 - p.tuck) + 0.45 * p.grab - 0.16 * p.ease
    + 0.1 * p.plough + 0.5 * p.push * Math.sin(Math.PI * smooth(0, 0.85, p.stroke));
  const apart = lean * 0.34 * (1 - across) - p.skid * 0.78 + p.twirl * 0.5 - 0.55 * p.switched;
  const chest: Turn = [apart, hinge * 1.22 + 0.05 - 0.03 * p.breath, over * 0.34 - 0.2 * p.grab * -1];
  const hips: Turn = [apart * 0.42 + 0.06 * p.shift, hinge * 0.62, over * 0.62 - 0.07 * p.shift];

  // Hips inside the turn, and as far back as a flexed boot leaves the knees in front.
  const high = 1.052 - 0.4 * fold - 0.05 * hard - 0.06 * p.tuck + 0.02 * p.reach;
  const standing = high - LEN.hipD - ANKLE_M.skis;
  const flex = Math.min(0.5, 0.06 + Math.acos(clamp(standing / LEG, -1, 1)) * 0.72);
  const drop = standing - LEN.shin * Math.cos(flex);
  const behind = LEN.shin * Math.sin(flex) - Math.sqrt(Math.max(0, LEN.thigh ** 2 - drop ** 2));
  const pelvis = vec(
    -Math.sin(over) * (high + 0.07) - 0.04 * p.shift,
    Math.cos(over) * high + raise * 0.6,
    behind + 0.035 - 0.05 * p.plough - 0.03 * p.reach + 0.04 * p.load,
  );
  const { shoulders } = trunkOf({ pelvis, hips, chest });

  // Hands in front and apart, where the eyes can see them; the inside one carried higher.
  const carry = turned(apart * 0.8, 0.12 * hinge, over * 0.45);
  const strokeZ = Math.cos(p.stroke * Math.PI * 2);
  const drive = p.stroke < 0.5 ? p.stroke * 2 : 1 - smooth(0.5, 1, p.stroke);
  const hands: THREE.Vector3[] = [];
  const poles: THREE.Vector3[] = [];
  const elbows: THREE.Vector3[] = [];
  SIDES.forEach((s, i) => {
    const plant = Math.max(0, -s * p.plant) * (1 - p.tuck) * (1 - p.air);
    const inside = Math.max(0, -s * lean) * (1 - across);
    const outside = Math.max(0, s * lean) * (1 - across);
    const at = (x: number, y: number, z: number) => shoulders[i].clone().add(vec(s * x, y, z).applyQuaternion(carry));
    const hand = at(0.17 + 0.05 * hard + 0.03 * p.plough, -0.3 + 0.06 * inside - 0.05 * outside - 0.12 * p.ease, 0.37 + 0.04 * outside - 0.17 * p.ease);
    // From the rider's own eyes the hands ride at the lower edge of the picture, not under it.
    hand.lerp(at(0.07 + 0.03 * hard, -0.11 + 0.05 * inside - 0.03 * outside, 0.51), p.own);
    // At each change of edges one pole swings forward and touches the snow.
    hand.lerp(at(mix(0.14, 0.05, p.own), mix(-0.22, -0.02, p.own), mix(0.47, 0.54, p.own)), plant);
    hand.lerp(at(0.2, -0.36, -0.05), p.load * 0.8);
    const tucked = shoulders[0].clone().add(shoulders[1]).multiplyScalar(0.5).add(vec(s * 0.075, -0.13, 0.4).applyQuaternion(turned(apart, 0.15, over * 0.4)));
    hand.lerp(tucked, p.tuck * (1 - p.air) * (1 - p.push));
    hand.lerp(at(0.36 - 0.12 * Math.abs(p.twirl), -0.06 + 0.04 * p.reach, 0.2 + 0.12 * s * p.twirl), p.air * (1 - p.grab) * 0.9);
    hand.lerp(at(0.4, -0.1, 0.12), p.rail * 0.9);
    // Double poling: reach, drive past the hips, recover.
    hand.lerp(pelvis.clone().add(vec(s * 0.26, 0.36 - 0.4 * drive, 0.16 + 0.42 * strokeZ)), p.push);
    if (p.grab > 0) {
      if (s < 0) hand.lerp(vec(-0.085, 0.045, -0.1).applyQuaternion(feet[1].q).add(feet[1].p), p.grab);
      else hand.lerp(at(0.4, 0.22, 0.1), p.grab);
    }
    // The right hand on the stick of a tow bar (`HELD` in world/lifts/carriers.ts).
    if (s < 0) hand.lerp(vec(-0.3, 1.14, -0.17), p.lift);
    hands.push(hand);

    const pole = vec(s * (0.2 + 0.1 * p.air), -0.66, -0.72).applyQuaternion(turned(apart * 0.6, 0, 0));
    pole.lerp(vec(s * 0.3, -0.92, 0.18), p.ease * 0.9);
    pole.lerp(vec(s * 0.09, -0.2, -1), p.tuck * (1 - p.push));
    pole.lerp(vec(s * 0.1, -0.9, 0.5), plant);
    if (p.push > 0) {
      const tip = vec(s * 0.36, 0, mix(0.22, -1.05, p.stroke < 0.5 ? p.stroke * 2 : 1));
      const stuck = tip.sub(hand).normalize();
      pole.normalize().lerp(stuck.lerp(vec(s * 0.2, -0.72, 0.05), smooth(0.55, 0.98, p.stroke)), p.push);
    }
    // The hand on the ski holds its pole out to the side, clear of both.
    if (s < 0) pole.normalize().lerp(vec(-0.85, 0.12, -0.5), p.grab);
    poles.push(pole.normalize());
    elbows.push(vec(s * mix(0.62, 0.2, p.push), mix(-0.62, -0.25, p.push), mix(-0.5, -0.9, p.push)).applyQuaternion(turned(apart, 0, over * 0.4)));
  });

  const look = clamp(p.look - lean * 0.3 * (1 - across), apart - 1.3, apart + 1.3);
  const head: Turn = [look, 0.1 + 0.16 * hinge - 0.12 * p.tuck, over * 0.12];
  return { pelvis, hips, chest, head, feet, hands, poles, elbows };
}

// ---- on a board ----

/** The way a board's rider faces: square across it, over the toe edge. */
const ACROSS = -QUARTER;

function boardFrame(p: Pose): Frame {
  const { edge } = tilt(p);
  const roll = edge * (1 - p.air) + 0.1 * p.air * (1 - p.grab) + 0.22 * p.grab;
  const raise = p.air * (0.04 + 0.42 * Math.max(0, p.crouch - 0.3)) * (1 - p.reach) + 0.2 * p.grab;
  return {
    p: vec(0, HALF_WAIST_M.board * Math.abs(Math.sin(roll)) + raise, 0),
    q: turned(0, -0.05 * p.air - 0.07 * p.tuck * p.air, roll),
  };
}

function boardFeet(board: Frame): Frame[] {
  return [0, 1].map((i) => ({
    p: vec(0, 0, i === 0 ? STANCE.half : -STANCE.half).applyQuaternion(board.q).add(board.p),
    q: board.q.clone().multiply(turned(ACROSS + STANCE.toes[i], 0, 0)),
  }));
}

function onBoard(p: Pose): Stance {
  const { across, over } = tilt(p);
  const lean = over / 0.74;
  const toe = smooth(0.04, 0.9, lean);
  const heel = smooth(0.04, 0.9, -lean);
  const fold = clamp(p.crouch + 0.42 * p.load + 0.14 * p.deep, 0, 1);
  const board = boardFrame(p);
  const feet = boardFeet(board);

  // Skating along the flat: the back foot out on the toe side, pushing.
  const t = p.stroke;
  const swing = t < 0.5 ? mix(0.16, -0.52, t * 2) : mix(-0.52, 0.16, smooth(0.5, 1, t));
  const out: Frame = { p: vec(-0.33, 0.12 * Math.sin(Math.PI * smooth(0.5, 1, t)) * (t > 0.5 ? 1 : 0), swing), q: turned(-0.35, t < 0.5 ? 0.5 * t : 0.3 * (1 - t), 0) };
  if (p.push > 0) feet[1] = blendFrame(feet[1], out, p.push);

  // Which way the trunk is turned: a little open to the nose, closed on the toes, opened on the heels.
  const open = 0.36 + 0.2 * p.tuck - 0.2 * toe + 0.3 * heel * (1 - across) - 0.34 * across * (p.skid > 0 ? 1 : 0) + 0.45 * p.push;
  const facingWay = ACROSS + mix(open, -open, p.switched);
  const turn = facingWay + p.twirl * 0.55;
  // Toe side: hips pushed over the toes, chest up. Heel side: sat back, the chest coming forward to balance.
  const hinge = 0.16 + 0.36 * fold + 0.42 * p.tuck + 0.3 * toe + 0.2 * heel + 0.55 * p.grab + 0.14 * p.load - 0.1 * p.reach - 0.1 * p.ease - 0.12 * p.push;
  const chest: Turn = [turn, hinge * 1.12 + 0.04 - 0.03 * p.breath, -0.12 * p.tuck * (1 - 2 * p.switched) - 0.18 * p.grab + 0.05 * p.shift];
  const hips: Turn = [mix(ACROSS, facingWay, 0.55) + 0.2 * p.twirl, hinge * 0.6 + 0.12 * heel - 0.22 * toe, -0.04 * p.shift];

  // The hips over the edge in use, on the line the lean balances along.
  const middle = feet[0].p.clone().lerp(feet[1].p, 0.5 * (1 - 0.85 * p.push));
  const high = 0.985 - 0.38 * fold * (1 - 0.35 * toe) - 0.02 * toe - 0.14 * heel - 0.05 * p.tuck + 0.02 * p.reach;
  const sit = 0.02 + 0.17 * fold * (1 - 0.9 * toe) - 0.13 * toe + 0.1 * heel + 0.1 * p.grab;
  const ahead = vec(Math.sin(hips[0]), 0, Math.cos(hips[0]));
  const pelvis = vec(middle.x - Math.sin(over) * high, Math.cos(over) * high + middle.y * 0.85, middle.z + 0.05 * p.tuck * (1 - 2 * p.switched) + 0.1 * p.shift * -0.4)
    .addScaledVector(ahead, -sit);
  const { shoulders } = trunkOf({ pelvis, hips, chest });

  // The front arm leads over the nose, the back one trails and balances.
  const level = turned(turn, 0, 0);
  const hands: THREE.Vector3[] = [];
  const elbows: THREE.Vector3[] = [];
  SIDES.forEach((s, i) => {
    const front = s > 0 ? 1 - p.switched : p.switched;
    const at = (x: number, y: number, z: number) => shoulders[i].clone().add(vec(s * x, y, z).applyQuaternion(level));
    const mixed = (a: readonly number[], b: readonly number[]) => at(mix(b[0], a[0], front), mix(b[1], a[1], front), mix(b[2], a[2], front));
    const hand = mixed([0.25, -0.43, 0.17], [0.19, -0.44, 0.08]);
    // From the rider's own eyes, looking over the front shoulder: the front hand leads into the picture.
    hand.lerp(mixed([0.5, -0.18, 0.14], [0.24, -0.4, 0.2]), p.own);
    hand.lerp(mixed([0.3, -0.4, 0.26], [0.4, -0.2, -0.02]), toe);
    hand.lerp(mixed([0.22, -0.2, 0.42], [0.36, -0.22, 0.2]), heel);
    hand.lerp(mixed([0.1, -0.5, 0.06], [0.08, -0.51, 0.05]), p.ease);
    hand.lerp(mixed([0.36, -0.34, 0.2], [0.22, -0.38, -0.14]), p.tuck * (1 - p.air));
    hand.lerp(mixed([0.18, -0.46, -0.16], [0.26, -0.4, -0.2]), p.load);
    hand.lerp(mixed([0.4 - 0.16 * Math.abs(p.twirl), -0.12, 0.18], [0.42 - 0.2 * Math.abs(p.twirl), -0.08, 0.06]), p.air * (1 - p.grab) * 0.9);
    hand.lerp(at(0.46, -0.06, 0.12), p.rail * 0.9);
    hand.lerp(mixed([0.26, -0.36, 0.24], [0.24, -0.34, 0.24 * Math.cos(t * Math.PI * 2)]), p.push);
    // The back hand takes the toe edge between the feet.
    if (s < 0) hand.lerp(vec(-HALF_WAIST_M.board - 0.03, 0.05, -0.02).applyQuaternion(board.q).add(board.p), p.grab);
    else hand.lerp(at(0.44, 0.16, -0.12), p.grab);
    // The right hand on the stick of a tow bar (`HELD` in world/lifts/carriers.ts).
    if (s < 0) hand.lerp(vec(-0.3, 1.14, -0.17), p.lift);
    hands.push(hand);
    elbows.push(vec(s * 0.6, -0.35, -0.75).applyQuaternion(level));
  });

  const look = clamp(p.look - lean * 0.22 * (1 - across), turn - 1.35, turn + 1.35);
  const head: Turn = [look, 0.1 + 0.1 * fold, 0.06 * lean];
  return { pelvis, hips, chest, head, feet, hands, poles: SIDES.map((s) => vec(s * 0.2, -1, 0)), elbows };
}

const blendFrame = (a: Frame, b: Frame, t: number): Frame => ({ p: a.p.clone().lerp(b.p, t), q: a.q.clone().slerp(b.q, t) });

// ---- what riding runs into ----

/** A stance worked out in a frame where the rider faces z, for skis as it is and for a board turned across. */
function about(gear: Gear, s: Omit<Stance, 'feet'>, feet: Frame[]): Stance {
  if (gear === 'skis') return { ...s, feet };
  const q = turned(ACROSS, 0, 0);
  const turn = (t: Turn): Turn => [t[0] + ACROSS, t[1], t[2]];
  return {
    pelvis: s.pelvis.applyQuaternion(q), hips: turn(s.hips), chest: turn(s.chest), head: turn(s.head), feet,
    hands: s.hands.map((h) => h.applyQuaternion(q)), poles: s.poles.map((h) => h.applyQuaternion(q)), elbows: s.elbows.map((h) => h.applyQuaternion(q)),
  };
}

/** Lying back in the snow, knees up, the gear flat. */
function resting(gear: Gear, p: Pose, feet: Frame[]): Stance {
  return about(gear, {
    pelvis: vec(0, 0.15, -0.52),
    hips: [0, -1.05, 0],
    chest: [0.04, -1.2 - 0.02 * p.breath, 0],
    head: [0.15, -0.75, 0.05],
    hands: [vec(0.62, 0.07, -0.86), vec(-0.5, 0.06, -0.62)],
    poles: [vec(0.45, -0.02, 0.9), vec(-0.35, -0.02, 0.93)],
    elbows: [vec(0.5, -0.5, 0.3), vec(-0.5, -0.5, 0.3)],
  }, feet);
}

/** Down and sliding on one hip, legs and arms anywhere. */
function down(gear: Gear): Stance {
  const feet = gear === 'skis'
    ? [{ p: vec(0.22, 0.2, 0.28), q: turned(0.5, -0.3, 0.5) }, { p: vec(-0.26, 0.05, 0.1), q: turned(-0.25, -0.1, 0.35) }]
    : boardFeet(tossed);
  return about(gear, {
    pelvis: vec(0.12, 0.16, -0.42),
    hips: [0.3, -0.85, -0.5],
    chest: [0.55, -0.95, -0.35],
    head: [0.3, -0.35, -0.1],
    hands: [vec(0.75, 0.16, -0.7), vec(-0.42, 0.62, -0.55)],
    poles: [vec(0.8, -0.08, 0.5), vec(-0.5, -0.2, -0.8)],
    elbows: [vec(0.4, 0.2, -0.6), vec(-0.6, -0.3, -0.4)],
  }, feet);
}
const tossed: Frame = { p: vec(-0.02, 0.2, 0), q: turned(0.1, 0.08, -0.55) };

/** Up onto the feet again, one hand still on the snow. */
function gettingUp(gear: Gear, feet: Frame[]): Stance {
  return about(gear, {
    pelvis: vec(0.1, 0.42, -0.32),
    hips: [0.15, 0.35, -0.12],
    chest: [0.35, 0.85, -0.22],
    head: [0.2, 0.3, 0],
    hands: [vec(0.5, 0.08, -0.12), vec(-0.2, 0.52, 0.2)],
    poles: [vec(0.75, -0.03, -0.6), vec(-0.2, -0.5, -0.8)],
    elbows: [vec(0.6, 0.2, -0.5), vec(-0.6, -0.5, -0.4)],
  }, feet);
}

/**
 * Flat out in the wingsuit, arms and legs spread, the gear carried so that it meets the air edge on: the
 * whole figure is pitched forward. A board is turned across, under both feet.
 */
function soaring(gear: Gear, p: Pose): Stance {
  const pelvis = vec(0, 1.0, 0);
  const hips: Turn = [0, -0.02, 0.1 * p.lean];
  const chest: Turn = [0, -0.16, 0.12 * p.lean];
  const { shoulders } = trunkOf({ pelvis, hips, chest });
  const feet = gear === 'skis'
    ? SIDES.map((k) => ({ p: vec(k * 0.26, 0.12, 0.2), q: turned(k * 0.1, -0.34, -k * 0.14) }))
    : boardFeet({ p: vec(0, 0.14, 0.22), q: turned(0, -0.3, 0).multiply(turned(QUARTER, 0, 0)) });
  return {
    pelvis, hips, chest, feet,
    head: [0.1 * -p.lean, -0.75, 0.1 * p.lean],
    hands: SIDES.map((k, i) => shoulders[i].clone().add(vec(k * 0.45, -0.36 - 0.06 * k * p.lean, -0.02))),
    poles: SIDES.map((k) => vec(k * 0.12, -1, -0.12).normalize()),
    elbows: SIDES.map((k) => vec(k * 0.3, 0.3, -0.8)),
  };
}

/** Hanging under the wing, a brake line in each hand. */
function hanging(s: Stance, gear: Gear, p: Pose): Stance {
  // On a board the trunk turns to face the flight; the feet stay across it.
  const turn = gear === 'board' ? -0.4 : 0;
  const across = gear === 'board' ? -0.9 : 0;
  const pelvis = vec(-0.1 * p.lean, 0.99, gear === 'board' ? 0.02 : -0.1);
  const hips: Turn = [across, -0.1, 0.14 * p.lean];
  const chest: Turn = [turn, 0.02 - 0.14 * p.pitch, 0.1 * p.lean];
  const { shoulders } = trunkOf({ pelvis, hips, chest });
  const hands = SIDES.map((k, i) => {
    const pull = clamp(0.72 * p.pitch + 0.54 * Math.max(0, -k * p.lean), -0.25, 1);
    return shoulders[i].clone().add(vec(k * 0.1, 0.4 - 0.42 * pull, 0.14).applyQuaternion(turned(turn * 0.5, 0, 0)));
  });
  return {
    ...s, pelvis, hips, chest, hands,
    head: [clamp(p.look - 0.3 * p.lean, turn - 1.3, turn + 1.3), 0.18, 0.1 * p.lean],
    poles: SIDES.map((k) => vec(k * 0.25, -0.9, -0.4).normalize()),
    elbows: SIDES.map((k) => vec(k * 0.8, -0.5, 0.1).applyQuaternion(turned(turn, 0, 0))),
  };
}

/**
 * Sat on a lift with the knees bent over the seat's edge, half a metre up, hands on the bar or the knees. The gear hangs:
 * skis a little nose down, a board turned across under both feet.
 */
function seated(gear: Gear, p: Pose): Stance {
  const pelvis = vec(0, 0.62, -0.1);
  const hips: Turn = [0, -0.12, 0];
  const chest: Turn = [0.05 * p.look, 0.04 - 0.03 * p.breath, 0];
  const feet = gear === 'skis'
    ? SIDES.map((k) => ({ p: vec(k * 0.13, 0.02, 0.38), q: turned(k * 0.05, 0.1, 0) }))
    : boardFeet({ p: vec(0, 0.03, 0.38), q: turned(0, 0.12, 0).multiply(turned(QUARTER, 0, 0)) });
  return {
    pelvis, hips, chest, feet,
    head: [clamp(p.look, -1, 1), 0.12, 0],
    hands: SIDES.map((k) => vec(k * 0.22, 0.87, 0.3)),
    poles: SIDES.map((k) => vec(k * 0.1, -0.75, 0.62).normalize()),
    elbows: SIDES.map((k) => vec(k * 0.6, -0.6, -0.5)),
  };
}

// ---- from a stance to a body ----

/** Every joint for a pose. */
export function poseOf(gear: Gear, p: Pose): Posed {
  const riding = gear === 'skis' ? onSkis(p) : onBoard(p);
  const flat = gear === 'skis'
    ? SIDES.map((s) => ({ p: vec(s * 0.15, 0, 0), q: turned(s * 0.06, 0, 0) }))
    : boardFeet({ p: vec(), q: new THREE.Quaternion() });
  let s = riding;
  s = blend(s, hanging(s, gear, p), p.wing);
  s = blend(s, soaring(gear, p), p.suit);
  s = blend(s, seated(gear, p), p.sit);
  s = blend(s, resting(gear, p, flat), p.lie);
  if (p.fall > 0) s = blend(s, blend(down(gear), gettingUp(gear, flat), p.rise), p.fall);
  return assemble(gear, s, gear === 'board' ? boardUnder(s) : null, p);
}

/** The board lies under whichever foot is strapped in: the front one. */
function boardUnder(s: Stance): Frame {
  const q = s.feet[0].q.clone().multiply(turned(ACROSS + STANCE.toes[0], 0, 0).invert());
  return { p: s.feet[0].p.clone().sub(vec(0, 0, STANCE.half).applyQuaternion(q)), q };
}

function assemble(gear: Gear, s: Stance, board: Frame | null, p: Pose): Posed {
  const ankleUp = ANKLE_M[gear];
  const ankles = s.feet.map((f) => vec(0, ankleUp, 0).applyQuaternion(f.q).add(f.p));
  const hipsAt = () => {
    const q = turned(...s.hips);
    return SIDES.map((k) => vec(k * LEN.hipW, -LEN.hipD, 0).applyQuaternion(q).add(s.pelvis));
  };
  // A leg is never locked: the hips give way softly before one would be.
  let hips = hipsAt();
  for (let i = 0; i < 8; i++) {
    const over = hips.map((h, k) => h.distanceTo(ankles[k]) - LEG * 0.985);
    const k = over[0] > over[1] ? 0 : 1;
    if (over[k] <= 0) break;
    s.pelvis.addScaledVector(ankles[k].clone().sub(hips[k]).normalize(), over[k] * 1.02);
    hips = hipsAt();
  }
  const { top, chestAt, neck, shoulders } = trunkOf(s);
  const headQ = turned(...s.head);
  const headAt = neck.clone()
    .add(vec(0, LEN.neck, 0).applyQuaternion(top.clone().slerp(headQ, 0.5)))
    .add(vec(0, 0, 0.012).applyQuaternion(headQ));

  const wrists: THREE.Vector3[] = [];
  const hands: THREE.Quaternion[] = [];
  const poles: Frame[] = [];
  const elbows = SIDES.map((k, i) => {
    const grip = s.hands[i].clone();
    const bend = bendLimb(shoulders[i], grip, LEN.upperArm, LEN.foreArm + LEN.grip * 0.96, s.elbows[i]);
    const along = grip.sub(bend.joint).normalize();
    const wrist = bend.joint.clone().addScaledVector(along, LEN.foreArm);
    wrists.push(wrist);
    if (gear === 'skis') {
      // The fist holds the pole; a wrist only turns so far, so the pole gives way before it does.
      const shaft = s.poles[i].clone();
      const bendAt = shaft.dot(along);
      const most = 0.82;
      if (Math.abs(bendAt) > most) {
        const aside = shaft.clone().addScaledVector(along, -bendAt).normalize();
        if (aside.lengthSq() < 0.5) aside.copy(s.elbows[i]).addScaledVector(along, -s.elbows[i].dot(along)).normalize();
        shaft.copy(along).multiplyScalar(Math.sign(bendAt) * most).addScaledVector(aside, Math.sqrt(1 - most * most));
      }
      const fist = wrist.clone().addScaledVector(along, LEN.grip);
      const room = fist.y - 0.03;
      const planted = Math.max(p.push * (p.stroke < 0.5 ? 1 : 0), Math.max(0, -k * p.plant));
      if (-shaft.y * POLE_M > room && planted < 0.5 && p.lie + p.fall + p.air + p.suit + p.wing < 0.5) {
        // Never through the snow: the tip slides out behind instead.
        const flatWay = Math.hypot(shaft.x, shaft.z) || 1;
        const far = poleReach(Math.max(0, room)) / POLE_M;
        shaft.set((shaft.x / flatWay) * far, -Math.max(0, room) / POLE_M, (shaft.z / flatWay) * far);
      }
      const up = shaft.clone().negate();
      const back = along.clone().negate();
      back.addScaledVector(up, -back.dot(up)).normalize();
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vec().crossVectors(back, up), back, up));
      hands.push(q);
      poles.push({ p: vec(0, -LEN.grip, 0).applyQuaternion(q).add(wrist), q });
    } else {
      // Thumbs forward and up, palms towards the body.
      const thumb = vec(0, 0.35, 1).applyQuaternion(turned(s.chest[0], 0, 0));
      hands.push(facing(along.clone().negate(), thumb));
      poles.push({ p: wrist.clone(), q: new THREE.Quaternion() });
    }
    return bend;
  });

  const knees = hips.map((h, i) => bendLeg(h, ankles[i], s.feet[i].q));
  const joints: Joints = {
    pelvis: { p: s.pelvis, q: turned(...s.hips) },
    chest: { p: chestAt, q: top },
    neck,
    head: { p: headAt, q: headQ },
    hips, knees, ankles, feet: s.feet.map((f) => f.q), shoulders, elbows, wrists, hands,
  };

  const bendBetween = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, most: number) =>
    clamp(b.clone().sub(a).angleTo(c.clone().sub(b)) / most, 0, 1);
  const bent = new Float32Array(7);
  const body = chestAt.clone().sub(s.pelvis);
  for (let i = 0; i < 2; i++) {
    bent[i] = bendBetween(shoulders[i], elbows[i].joint, wrists[i], 1.9);
    bent[2 + i] = bendBetween(hips[i], knees[i].joint, ankles[i], 1.9);
    bent[4 + i] = clamp((Math.PI - body.angleTo(knees[i].joint.clone().sub(hips[i]))) / 1.9, 0, 1);
  }
  bent[6] = clamp(Math.abs(s.chest[1] - s.hips[1]) / 0.6 + Math.abs(s.chest[0] - s.hips[0]) / 1.2, 0, 1);
  return { joints, board: board ?? { p: vec(), q: new THREE.Quaternion() }, skis: s.feet, poles, bent };
}
