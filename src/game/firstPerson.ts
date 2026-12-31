/**
 * The ride from the rider's own eyes. The eye is on the figure's head, wherever the pose has put it, so it drops with
 * the legs at a landing and goes into a turn with the body. The head then does what a head does: it stays nearer
 * upright than the body and comes over late, the eyes go ahead into the turn, the gaze follows the slope, and a landing
 * makes it nod once and swing back. Nothing is random: a replay sees what the ride saw.
 *
 * What the head does, and the numbers of its nod, follow First Tracks' `lookout` (src/film/rig.py), Copyright (c) 2026
 * Robin Witzner, MIT licence: see NOTICE.md.
 */

import * as THREE from 'three';
import { Springs } from './figure/motion';
import { poseOf, type Gear } from './figure/pose';
import { clamp } from './figure/skeleton';
import { RiderStance } from './rider';
import type { Point3, RiderPose } from './rideRenderer';

/** The lens a pair of eyes needs to have the hands and the tips of the skis in the picture, degrees upright. */
export const HEAD_LENS = 78;
/** How upright the picture is, by its width over its height: 0 as wide as it is tall or wider, to 0.6. */
export const uprightOf = (aspect: number) => clamp(1 - aspect, 0, 0.6);
/** An upright picture (a phone held up) is narrow, so its lens is wider, for something at either side of the way. */
export const headLens = (aspect: number) => HEAD_LENS + 26 * uprightOf(aspect);
/** The picture begins this near the eye, metres: the jacket and the arms are right in front of it. */
export const HEAD_NEAR_M = 0.12;
/** From the joint at the top of the neck to the eyes, metres. */
const EYE = { ahead: 0.06, up: 0.12 };
/** How far ahead the eye looks, metres: only the way to it matters. */
const FAR_M = 14;
/** Degrees over at the most in a turn: the body is over by 45. */
const OVER = 13;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface HeadView {
  eye: Point3;
  target: Point3;
  /** Positive with the head laid over to the right. */
  rollDegrees: number;
}

/** The nod after meeting the snow at `impact` m/s, `ago` seconds ago: 1 down at the hardest, then a little back. */
export function nod(impact: number, ago: number): number {
  if (ago > 1.6) return 0;
  const hard = clamp((impact - 1) / 7, 0, 1);
  return hard * 2.01 * Math.exp(-ago / 0.24) * Math.sin(2 * Math.PI * 1.25 * ago);
}

export class FirstPerson {
  private readonly stance: RiderStance;
  private readonly springs = new Springs();
  private readonly normal = new THREE.Vector3();
  private readonly head = new THREE.Vector3();
  private headingWas: number | null = null;

  /** `calm`: for somebody who asks for less motion, the picture stays level and does not nod. */
  constructor(private gear: Gear, private readonly calm = false) {
    this.stance = new RiderStance(gear);
  }

  setGear(gear: Gear): void {
    this.gear = gear;
    this.stance.setGear(gear);
  }

  /** What the rider sees in this pose, in a picture of this `aspect`; at once when `dt` is 0. */
  step(s: RiderPose, dt: number, aspect = 1): HeadView {
    const { springs, calm } = this;
    const go = (name: string, to: number, rate: number) => springs.to(name, to, rate, dt);
    const { x, y, z } = s.normal;
    const { pose } = this.stance.step({ ...s, normal: this.normal.set(x, y, z) }, dt);
    this.stance.place.updateMatrixWorld(true);
    const head = this.head.copy(poseOf(this.gear, pose).joints.head.p).applyMatrix4(this.stance.place.matrixWorld);

    const seated = s.onLift && s.seat?.kind !== 'tow';
    const aloft = !s.grounded && !s.onLift;
    // The eyes go ahead into the turn: by how fast the way is turning, and by the lean before it has begun to.
    const turning = dt > 0 && this.headingWas !== null ? clamp(wrap(s.heading - this.headingWas) / dt, -2.5, 2.5) : 0;
    this.headingWas = s.heading;
    const lead = seated || s.fallen ? 0 : clamp(0.26 * turning - 0.17 * s.lean, -0.5, 0.5) * (calm ? 0.4 : 1);
    const yaw = s.heading + go('lead', lead, 4.5);

    // Down the slope, and below it, so the snow just ahead and the tips are in the picture. In the air, to the landing.
    const along = -(x * Math.sin(s.heading) + z * Math.cos(s.heading)) / Math.max(0.2, y);
    const slope = aloft ? clamp(Math.atan2(s.climb, Math.max(4, s.speed)), -0.9, 0.35) : Math.atan(along);
    // A tall picture has the snow underfoot in it already: it looks further out, or most of it is bare snow.
    const below =
      seated ? 0.09 : s.lying ? -0.12 : s.fallen ? 0.2 : (aloft ? 0.3 : 0.33 - 0.06 * s.tuck) - 0.3 * uprightOf(aspect);
    const gaze = go('gaze', (seated ? 0 : 0.72 * clamp(slope, -0.9, 0.6)) - below, aloft ? 4 : 5);
    const blow = calm || !s.grounded ? 0 : nod(s.impact ?? 0, s.landed ?? 9);
    const pressed = calm || !s.grounded ? 0 : clamp((s.weight ?? 1) - 1, -0.6, 1);
    const pitch = gaze - 0.13 * blow - go('pressed', 0.022 * pressed, 12);

    // The body topples in first and the neck gives way after it; branches in the face turn it aside.
    const brushed = s.brushed ?? 9;
    const flinch = brushed < 0.7 ? (s.brush ?? 0) * 3.2 * Math.sin((Math.PI * brushed) / 0.7) : 0;
    const over = calm || seated || s.fallen ? 0 : OVER * s.lean * (aloft ? 0.6 : 1) - flinch;
    const rollDegrees = go('over', over, 5) + (calm ? 0 : 1.4 * blow);

    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    const eye = { x: head.x + sin * EYE.ahead, y: head.y + EYE.up, z: head.z + cos * EYE.ahead };
    const level = Math.cos(pitch) * FAR_M;
    return { eye, target: { x: eye.x + sin * level, y: eye.y + Math.sin(pitch) * FAR_M, z: eye.z + cos * level }, rollDegrees };
  }
}
