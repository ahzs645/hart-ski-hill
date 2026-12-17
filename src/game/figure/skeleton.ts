/**
 * The rider's bones: an adult 1.76 m tall, how the limbs bend, and how far each bone has turned from
 * the stance the clothes were cut in (`BIND`). Half-way bones at the shoulders, elbows, hips and knees
 * let a deep bend fold round the joint instead of pinching.
 *
 * Figure frame: y away from the snow, z the way the rider goes, x to the rider's left.
 *
 * The helper bones and the rule that keeps a shin square in its boot follow Cold Smoke
 * (src/08_skier.js `half`, `knee`), Copyright (c) 2026 Huisky, MIT licence: see NOTICE.md.
 */

import * as THREE from 'three';

/** Metres. */
export const LEN = {
  thigh: 0.43,
  shin: 0.42,
  hipW: 0.092,
  hipD: 0.05,
  spine: 0.24,
  chest: 0.25,
  shoulderW: 0.185,
  shoulderD: 0.06,
  upperArm: 0.3,
  foreArm: 0.26,
  /** Wrist to the middle of the fist. */
  grip: 0.085,
  neck: 0.1,
  /** Top of the neck to the crown. */
  head: 0.19,
  /** Ankle joint above the bottom of the foot. */
  foot: 0.08,
} as const;

/** Limbs come in pairs, the left one first. */
export const BONE = {
  pelvis: 0, spine: 1, chest: 2, neck: 3, head: 4,
  shoulder: 5, upperArm: 7, elbow: 9, foreArm: 11, hand: 13,
  hip: 15, thigh: 17, knee: 19, shin: 21, foot: 23,
} as const;
export const BONES = 25;

/** A place and a way round. */
export interface Frame {
  p: THREE.Vector3;
  q: THREE.Quaternion;
}

export const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 at `a` to 1 at `b` (either way round), level at both ends. */
export function smooth(a: number, b: number, v: number): number {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Turned left by `yaw`, tipped forward by `pitch` and over to the right by `roll`. */
export function turned(yaw: number, pitch: number, roll: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YZX'));
}

const basis = new THREE.Matrix4();

/** The way round whose y is `up` and whose z is as near `front` as it can be. */
export function facing(up: THREE.Vector3, front: THREE.Vector3): THREE.Quaternion {
  const y = up.clone().normalize();
  const x = vec().crossVectors(y, front);
  if (x.lengthSq() < 1e-10) x.crossVectors(y, Math.abs(y.z) < 0.9 ? vec(0, 0, 1) : vec(1, 0, 0));
  x.normalize();
  return new THREE.Quaternion().setFromRotationMatrix(basis.makeBasis(x, y, vec().crossVectors(x, y)));
}

/** Where a two-part limb bends, and which way it bends. */
export interface Bend {
  joint: THREE.Vector3;
  out: THREE.Vector3;
}

function fold(root: THREE.Vector3, target: THREE.Vector3, a: number, b: number) {
  const along = target.clone().sub(root);
  const reach = clamp(along.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3);
  along.normalize();
  target.copy(root).addScaledVector(along, reach);
  const t = (a * a - b * b + reach * reach) / (2 * reach);
  return { along, t, height: Math.sqrt(Math.max(0, a * a - t * t)) };
}

/**
 * Where a two-part limb bends: the joint between `root` and `target`, pushed
 * towards `pole`. Pulls `target` in when it is out of reach.
 */
export function bendLimb(root: THREE.Vector3, target: THREE.Vector3, a: number, b: number, pole: THREE.Vector3): Bend {
  const { along, t, height } = fold(root, target, a, b);
  const out = pole.clone().addScaledVector(along, -pole.dot(along));
  if (out.lengthSq() < 1e-8) out.set(along.y, -along.x, 0);
  out.normalize();
  return { joint: root.clone().addScaledVector(along, t).addScaledVector(out, height), out };
}

/**
 * The knee of a leg in a boot: it folds over the toes, and of all the places it could be it takes the
 * one nearest to keeping the shin upright between the sides of the boot, `boot` being the boot's frame.
 */
export function bendLeg(hip: THREE.Vector3, ankle: THREE.Vector3, boot: THREE.Quaternion): Bend {
  const { along, t, height } = fold(hip, ankle, LEN.thigh, LEN.shin);
  const front = vec(0, 0.5, 1).applyQuaternion(boot);
  const side = vec(1, 0, 0).applyQuaternion(boot);
  const e1 = front.addScaledVector(along, -front.dot(along)).normalize();
  const e2 = vec().crossVectors(along, e1);
  // The knee's height over the boot's side, as the knee swings round the line from hip to ankle.
  const base = (t - hip.distanceTo(ankle)) * along.dot(side);
  const b = height * e1.dot(side);
  const c = height * e2.dot(side);
  let swing = 0;
  // A few damped steps from straight ahead: the answer moves smoothly and never flips to the other side.
  for (let i = 0; i < 4; i++) {
    const off = base + b * Math.cos(swing) + c * Math.sin(swing);
    const slope = -b * Math.sin(swing) + c * Math.cos(swing);
    swing -= (off * slope + 0.02 * swing) / (slope * slope + 0.02);
    swing = clamp(swing, -0.8, 0.8);
  }
  const out = e1.multiplyScalar(Math.cos(swing)).addScaledVector(e2, Math.sin(swing));
  return { joint: hip.clone().addScaledVector(along, t).addScaledVector(out, height), out };
}

/** The joints of a body, the left limb first in each pair. */
export interface Joints {
  pelvis: Frame;
  chest: Frame;
  /** The bottom of the neck, at the collar. */
  neck: THREE.Vector3;
  head: Frame;
  hips: THREE.Vector3[];
  knees: Bend[];
  ankles: THREE.Vector3[];
  feet: THREE.Quaternion[];
  shoulders: THREE.Vector3[];
  elbows: Bend[];
  wrists: THREE.Vector3[];
  hands: THREE.Quaternion[];
}

/** Every bone's frame for a body's joints. */
export function bonesOf(j: Joints): Frame[] {
  const bones: Frame[] = new Array(BONES);
  const front = (q: THREE.Quaternion) => vec(0, 0, 1).applyQuaternion(q);
  bones[BONE.pelvis] = j.pelvis;
  bones[BONE.spine] = {
    p: j.pelvis.p,
    q: facing(j.chest.p.clone().sub(j.pelvis.p), front(j.pelvis.q).add(front(j.chest.q))),
  };
  bones[BONE.chest] = j.chest;
  bones[BONE.neck] = { p: j.neck, q: facing(j.head.p.clone().sub(j.neck), front(j.chest.q).add(front(j.head.q))) };
  bones[BONE.head] = j.head;
  for (let i = 0; i < 2; i++) {
    const at = (bone: number, p: THREE.Vector3, up: THREE.Vector3, towards: THREE.Vector3) => {
      bones[bone + i] = { p, q: facing(up, towards) };
    };
    const { joint: elbow, out: back } = j.elbows[i];
    const crook = back.clone().negate();
    at(BONE.upperArm, j.shoulders[i], j.shoulders[i].clone().sub(elbow), crook);
    at(BONE.foreArm, elbow, elbow.clone().sub(j.wrists[i]), crook);
    bones[BONE.hand + i] = { p: j.wrists[i], q: j.hands[i] };
    const { joint: knee, out: ahead } = j.knees[i];
    at(BONE.thigh, j.hips[i], j.hips[i].clone().sub(knee), ahead);
    at(BONE.shin, knee, knee.clone().sub(j.ankles[i]), ahead);
    bones[BONE.foot + i] = { p: j.ankles[i], q: j.feet[i] };
    for (const [half, at2] of [[BONE.shoulder, j.shoulders[i]], [BONE.elbow, elbow], [BONE.hip, j.hips[i]], [BONE.knee, knee]] as const)
      bones[half + i] = { p: at2, q: new THREE.Quaternion() };
  }
  return bones;
}

/** The stance the clothes are cut in: standing easy, arms away from the sides, knees and elbows a little bent. */
function bindJoints(): Joints {
  const none = new THREE.Quaternion();
  const pelvis = { p: vec(0, 1, 0), q: none };
  const chest = { p: vec(0, 1 + LEN.spine, 0), q: none };
  const neck = vec(0, 1 + LEN.spine + LEN.chest, 0);
  const j: Joints = {
    pelvis, chest, neck, head: { p: neck.clone().add(vec(0, LEN.neck, 0)), q: none },
    hips: [], knees: [], ankles: [], feet: [none, none], shoulders: [], elbows: [], wrists: [], hands: [],
  };
  for (const side of [1, -1]) {
    const hip = vec(side * LEN.hipW, 1 - LEN.hipD, 0);
    const knee = hip.clone().addScaledVector(vec(side * 0.15, -0.97, 0.19).normalize(), LEN.thigh);
    const ankle = knee.clone().addScaledVector(vec(side * 0.06, -0.97, -0.23).normalize(), LEN.shin);
    j.hips.push(hip);
    j.knees.push({ joint: knee, out: vec(0, 0.2, 1).normalize() });
    j.ankles.push(ankle);
    const shoulder = neck.clone().add(vec(side * LEN.shoulderW, -LEN.shoulderD, 0));
    const elbow = shoulder.clone().addScaledVector(vec(side * 0.66, -0.75, 0).normalize(), LEN.upperArm);
    const forearm = vec(side * 0.52, -0.76, 0.39).normalize();
    j.shoulders.push(shoulder);
    j.elbows.push({ joint: elbow, out: vec(0, 0, -1) });
    j.wrists.push(elbow.clone().addScaledVector(forearm, LEN.foreArm));
    j.hands.push(facing(forearm.negate(), vec(0, 0, 1)));
  }
  return j;
}

export const BIND_JOINTS = bindJoints();
export const BIND: Frame[] = bonesOf(BIND_JOINTS);
const UNBIND = BIND.map(({ q }) => q.clone().invert());

const HALVES = [
  [BONE.shoulder, BONE.chest, BONE.upperArm],
  [BONE.elbow, BONE.upperArm, BONE.foreArm],
  [BONE.hip, BONE.pelvis, BONE.thigh],
  [BONE.knee, BONE.thigh, BONE.shin],
] as const;

/** Gives the half-way bones their turn: half of what their joint is bent. */
export function settleHalves(bones: Frame[]): void {
  const a = new THREE.Quaternion();
  const b = new THREE.Quaternion();
  for (const [half, upper, lower] of HALVES) {
    for (let i = 0; i < 2; i++) {
      const top = upper === BONE.chest || upper === BONE.pelvis ? upper : upper + i;
      a.copy(bones[top].q).multiply(UNBIND[top]);
      b.copy(bones[lower + i].q).multiply(UNBIND[lower + i]);
      bones[half + i].q.copy(a.slerp(b, 0.5));
    }
  }
}

/** Each bone's movement from `BIND` as twelve numbers: three rows of a rotation and a shift. */
export function movesOf(bones: Frame[], out: Float64Array): void {
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  for (let i = 0; i < BONES; i++) {
    const e = m.makeRotationFromQuaternion(q.copy(bones[i].q).multiply(UNBIND[i])).elements;
    const from = BIND[i].p;
    const to = bones[i].p;
    for (let r = 0; r < 3; r++) {
      out[i * 12 + r * 4] = e[r];
      out[i * 12 + r * 4 + 1] = e[r + 4];
      out[i * 12 + r * 4 + 2] = e[r + 8];
      out[i * 12 + r * 4 + 3] = to.getComponent(r) - (e[r] * from.x + e[r + 4] * from.y + e[r + 8] * from.z);
    }
  }
}
