/**
 * The rider on the hill: where the figure stands, how it is turned, and what it flies with. How it holds
 * itself is worked out in `figure/`: the ride's numbers become a pose that moves with some weight
 * (`motion.ts`), the pose becomes joints (`pose.ts`), and the clothes and gear follow (`figure.ts`).
 *
 * Frame: z along the direction of travel, y away from the snow, -x to the right.
 */

import * as THREE from 'three';
import { SuitCloth, wingModel } from './figure/canopy';
import { Figure } from './figure/figure';
import { Motion, Springs } from './figure/motion';
import type { Gear } from './figure/pose';
import { clamp, mix } from './figure/skeleton';
import type { RiderPose } from './rideRenderer';
import { SLIDE_ANGLE } from './riding';

export type { Gear } from './figure/pose';

/** The rider at one moment, as `RiderPose`, with the snow's unit normal as a vector. */
export type RiderState = Omit<RiderPose, 'normal'> & { normal: THREE.Vector3 };

const UP = new THREE.Vector3(0, 1, 0);
const AHEAD = new THREE.Vector3(1, 0, 0);
/** The hips over the snow, which the body pitches about in the air. */
const HIPS_M = 0.95;
/** How far a rider in the wingsuit lies forward, radians. */
const SOAR = 1.05;
/** The last of a fall, in which the rider is getting up and no longer spinning. */
const RISING_S = 0.55;

export class Rider {
  readonly group = new THREE.Group();
  readonly figure = new Figure();
  private motion = new Motion();
  private readonly springs = new Springs();
  private readonly wing = wingModel();
  private readonly suit = new SuitCloth();
  private readonly tilt = new THREE.Quaternion();
  private readonly level = new THREE.Quaternion();
  private readonly turn = new THREE.Quaternion();
  private time = 0;
  /** How far a fall has spun the rider, radians, and how fast. */
  private tumble = 0;
  private tumbling = 0;

  constructor() {
    this.wing.traverse((part) => {
      part.castShadow = part.receiveShadow = true;
    });
    this.group.add(this.figure.group, this.wing, this.suit.mesh);
    this.suit.mesh.castShadow = this.suit.mesh.receiveShadow = true;
    this.wing.visible = this.suit.mesh.visible = false;
    this.group.name = 'rider';
  }

  get currentGear(): Gear {
    return this.figure.currentGear;
  }

  setGear(gear: Gear): void {
    if (gear === this.currentGear) return;
    this.figure.setGear(gear);
    this.motion = new Motion();
  }

  /** `dt` of 0 jumps straight to the pose. */
  update(s: RiderState, dt: number): void {
    const { springs } = this;
    const snap = dt <= 0;
    const go = (rate: number) => (snap ? 1 : 1 - Math.exp(-rate * dt));
    this.time += dt;
    const pose = this.motion.step(this.currentGear, s, dt);

    // Square to the snow; in the air, the gear comes level with the flight.
    const normal = s.grounded ? s.normal : UP.clone().lerp(s.normal, 0.35).normalize();
    this.level.setFromUnitVectors(UP, normal);
    this.tilt.slerp(this.level, go(s.grounded ? 14 : 5));

    // A fall spins the rider round, and the spin runs out as they get up.
    if (snap) this.tumble = this.tumbling = 0;
    else if (s.fallen && (s.down ?? 1) > RISING_S) {
      this.tumbling = s.speed * 0.55;
      this.tumble += this.tumbling * dt;
    } else if (this.tumble !== 0) {
      const left = Math.atan2(Math.sin(this.tumble), Math.cos(this.tumble));
      const gained = (this.tumbling + 7 * left) * dt;
      this.tumble = (left + gained) * Math.exp(-7 * dt);
      this.tumbling = (this.tumbling - 7 * gained) * Math.exp(-7 * dt);
    }

    const { suit, wing } = pose;
    const aloft = springs.to('aloft', s.grounded ? 0 : 1, 9, dt);
    const dip = aloft * clamp(-s.climb * 0.035, -0.25, 0.3) * (1 - wing) * (1 - suit) + suit * SOAR;
    // The gear is turned into a turn ahead of the body's path, less the more it is already across.
    const steer = springs.to('steer', s.lean, 12, dt) * (this.currentGear === 'board' ? 0.5 : 0.22) * (1 - Math.abs(s.slide)) * (1 - wing) * (1 - suit);
    const yaw = (s.backwards ? Math.PI : 0) + s.spin + s.slide * SLIDE_ANGLE - steer + this.tumble;

    const { group } = this;
    group.quaternion.copy(this.tilt).multiply(this.turn.setFromAxisAngle(UP, s.heading));
    const hips = new THREE.Vector3(0, HIPS_M, 0);
    group.position.set(s.x, s.y, s.z).add(hips.clone().applyQuaternion(group.quaternion));
    group.quaternion.multiply(this.turn.setFromAxisAngle(AHEAD, dip));
    group.position.sub(hips.applyQuaternion(group.quaternion));
    group.quaternion.multiply(this.turn.setFromAxisAngle(UP, yaw));

    this.figure.wear(pose);
    const { joints } = this.figure.posed;
    this.wing.visible = wing > 0.02;
    if (this.wing.visible) {
      this.wing.position.copy(joints.neck);
      this.wing.rotation.set(0.16 + Math.sin(this.time * 2.1) * 0.03, -yaw, pose.lean * (s.backwards ? -1 : 1) * 0.5);
      this.wing.scale.set(mix(0.2, 1, wing), mix(0.5, 1, wing), mix(0.4, 1, wing));
    }
    this.suit.mesh.visible = suit > 0.05;
    if (this.suit.mesh.visible) this.suit.stretch(joints, this.figure.bones, this.time);
  }
}
