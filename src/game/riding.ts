/**
 * How a board and a pair of skis ride. Speed is a direction as well as an amount:
 * the gear points one way, the rider moves another, and the edges turn the second
 * towards the first. Turns, skids, stops and caught edges all come from that.
 *
 * The edge biting after the body, driving the edges inside a turn, the loaded jump driven through a lip
 * and the branches that drag are after Cold Smoke's (MIT, Copyright (c) 2026 Huisky; NOTICE.md),
 * written anew for this model.
 *
 * No drawing and no browser here. Lengths are metres, times seconds, angles radians;
 * heading h points along (sin h, cos h) in (x east, z south), so right is (-cos h, sin h)
 * and turning right makes the heading smaller.
 */

import type { Vec2 } from '../hill/types';
import type { Gear } from './rider';

export interface Surface {
  /** 1 on a groomed run, 0 in powder. */
  groomed: number;
  /** 0 soft, 1 hard. */
  firm: number;
}

/** The top of a rail, from one end to the other. */
export interface Rail {
  a: { x: number; y: number; z: number };
  b: { x: number; y: number; z: number };
}

export interface RideGround {
  heightAt(x: number, z: number): number;
  slopeAt(x: number, z: number): { slopeX: number; slopeZ: number };
  surfaceAt(x: number, z: number): Surface;
  clamp(p: Vec2): Vec2;
  /**
   * The nearest tree the rider is inside of, or within `margin` metres of, if any, as tall as the picture shows it. With
   * a height `y` (feet, in the air), only one whose top reaches that high, with the reach it has there.
   */
  treeAt(x: number, z: number, margin?: number, y?: number): { x: number; z: number; reach: number; heightM: number; crownM?: number; bare: boolean } | null;
  rails: Rail[];
}

export interface RideInput {
  /** -1 left to 1 right. */
  steer: number;
  tuck: boolean;
  brake: boolean;
  boost: boolean;
  /** A grab in the air; on the snow, a half turn into or out of switch. */
  grab: boolean;
}

export interface RideExtras {
  wing: boolean;
  suit: boolean;
}

export interface RideTuning {
  gravityScale: number;
  dragScale: number;
  turnScale: number;
  boostStrength: number;
  falls: boolean;
}

export type FallCause = 'tree' | 'edge' | 'landing' | 'impact';

/** Contact with the trunk, measured before the rider slows or bounces away. */
export interface TreeHit {
  /** Speed into the bark, m/s. */
  impact: number;
  /** -1 left, 0 head on, 1 right. */
  side: number;
  bare: boolean;
}

/** Measured before a landing straightens the gear or slows the rider. */
export interface Touchdown {
  /** Speed into the surface and signed speed across the edges, in m/s. */
  impact: number;
  across: number;
  airTime: number;
}

export type RideEvent =
  | { type: 'takeoff' }
  | ({ type: 'land'; spinDeg: number; grabbed: boolean; switched: boolean } & Touchdown)
  /** A pole touched at the change of edge on skis: the side of the turn it starts, -1 left, 1 right. */
  | { type: 'pole'; side: -1 | 1 }
  /** In among a tree's branches, on the side they are. */
  | { type: 'brush'; side: number; hard: number }
  | { type: 'rail' }
  | { type: 'rail-end'; metres: number }
  | { type: 'pivot' }
  | { type: 'push' }
  | { type: 'bump'; cause: FallCause; tree?: TreeHit }
  | { type: 'fall'; cause: FallCause; tree?: TreeHit; touchdown?: Touchdown }
  | { type: 'up' };

const G = 9.81;
export const MAX_SPEED = 34;
const STEP = 1 / 120;
const HALF_TURN_S = 0.42;
/** How far the gear turns across the line of travel in a full stop. */
export const SLIDE_ANGLE = 1.35;
const DOWN_S = 1.5;
/** How long the edges take to bite after the body has gone over, seconds: on hard snow, in deep powder. Letting go takes half. */
const BITE_S = [0.06, 0.24] as const;
/** How far past its trunk a tree's branches reach the rider. */
export const BOUGHS_M = 0.9;
/** Seconds to straighten the legs. Begin just ahead of the lip. */
const LEG_DRIVE_S = 0.14;
const LIP_S = LEG_DRIVE_S + 0.02;

/** Most of the crouch is available early. Holding a little longer finishes it. */
export function jumpCharge(heldSeconds: number): number {
  return 1 - (1 - clamp(heldSeconds / 0.65, 0, 1)) ** 2;
}

// Integral of 2 sin²(πt) on [0, 1]. Sample differences give the same push at any frame rate.
const impulse = (t: number) => t - Math.sin(t * 2 * Math.PI) / (2 * Math.PI);

/** How long pulling down inside a turn drives the edges before it brakes after all: about one turn, seconds. */
const DRIVE_S = 1.1;

interface GearSpec {
  /** Turn rate at low speed, rad/s. */
  turn: number;
  /** How fast the rider gets from edge to edge, per second. */
  edgeRate: number;
  /** Sideways hold on packed snow, m/s². The turn radius at speed follows from it. */
  hold: number;
  spin: number;
  /** How far off straight a landing can be. */
  landing: number;
  /** Turning while riding backwards. */
  switchTurn: number;
  pushAccel: number;
  pushUpTo: number;
  pushPeriod: number;
}

const GEAR: Record<Gear, GearSpec> = {
  board: {
    turn: 2.3, edgeRate: 5, hold: 16, spin: 5.6, landing: 0.95, switchTurn: 0.85,
    pushAccel: 2.6, pushUpTo: 3.6, pushPeriod: 1.1,
  },
  skis: {
    turn: 2.75, edgeRate: 9, hold: 20, spin: 4.7, landing: 0.8, switchTurn: 0.5,
    pushAccel: 3.6, pushUpTo: 5.4, pushPeriod: 0.95,
  },
};

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const toward = (v: number, to: number, by: number) => (v < to ? Math.min(to, v + by) : Math.max(to, v - by));

export class Riding {
  gear: Gear = 'board';
  pos: Vec2 = { x: 0, z: 0 };
  /** Height of the base, metres above sea level. */
  y = 0;
  vx = 0;
  vz = 0;
  vy = 0;
  /** The way the rider is going; the camera follows it. */
  heading = 0;
  grounded = true;
  /** Edge in use: -1 left, 0 flat, 1 right. */
  edge = 0;
  /** Flight controls, -1 diving to 1 flaring. In flight edge is the bank. */
  pitch = 0;
  private opening = 0;
  /** The edge in the snow, which follows `edge`: at once on hard snow, late in powder. What turns the rider. */
  bite = 0;
  /** How far the edges are being driven over inside a turn, 0 to 1: a deeper, tighter arc. */
  deep = 0;
  /** What the legs carry, in body weights: more in a hollow or a compression, less over a roll. */
  load = 1;
  /** Gear turned across the travel, -1 to 1 of SLIDE_ANGLE; positive turns the nose left. */
  slide = 0;
  /** Skis in a wedge, 0 to 1. */
  plough = 0;
  /** Riding tail first. */
  backwards = false;
  /** Turn made since leaving the snow; positive is to the left. */
  spin = 0;
  /** Progress of a half turn on the snow, 0 to 1. */
  pivot = 0;
  /** Progress of one push along the flat, 0 to 1; 0 when not pushing. */
  push = 0;
  grabbing = false;
  /** Seconds left lying in the snow after a fall. */
  down = 0;
  rail: Rail | null = null;
  /** How far above the snow the rider's legs have let them drift while still riding. */
  gap = 0;

  private readonly ground: RideGround;
  private readonly tuning: RideTuning;
  private spinRate = 0;
  private grabTime = 0;
  private airTime = 0;
  private pop: { elapsed: number; duration: number; speed: number; x: number; y: number; z: number } | null = null;
  private railMetres = 0;
  private pivotWay = 1;
  private slideWay = 0;
  private grabWasHeld = false;
  private bumpWait = 0;
  private catching = 0;
  private brakeWasHeld = false;
  /** Down was pulled inside a turn: it drives the edges, until the turn, the speed or its time is gone. */
  private driving = false;
  private driveFor = 0;
  private turnHeld = 0;
  private brushWait = 0;
  /** The side of the last turn that was properly on edge. */
  private turnSide = 0;
  private events: RideEvent[] = [];

  constructor(ground: RideGround, tuning: RideTuning) {
    this.ground = ground;
    this.tuning = tuning;
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }

  /** Sets the speed, keeping the way the rider is going. */
  set speed(v: number) {
    const now = this.speed;
    if (now > 0.05) {
      this.vx *= v / now;
      this.vz *= v / now;
    } else {
      this.vx = Math.sin(this.heading) * v;
      this.vz = Math.cos(this.heading) * v;
    }
  }

  /** Fraction of travel across the edges. Even with the brake off, the skis can wash out in a turn. */
  get sideSlip(): number {
    return Math.min(1, Math.abs(this.split().aside) / Math.max(this.speed, 0.1));
  }

  /** How far the rider is turned from the way they are going, in the air or part-way into switch. */
  get turned(): number {
    return this.spin + (this.pivot > 0 ? this.pivot * Math.PI * this.pivotWay : 0);
  }

  /** Which edge a snowboarder is on. Riding regular, the right edge is the toe edge. */
  get onHeel(): boolean {
    return this.edge !== 0 && this.edge > 0 === this.backwards;
  }

  /** Puts the rider on the snow, still. */
  place(x: number, z: number, heading: number): void {
    this.pos = { x, z };
    this.heading = heading;
    this.y = this.ground.heightAt(x, z);
    this.vx = this.vz = this.vy = 0;
    this.grounded = true;
    this.pitch = this.opening = 0;
    this.edge = this.slide = this.plough = this.spin = this.pivot = this.push = this.gap = this.down = 0;
    this.bite = this.deep = this.turnHeld = this.brushWait = this.turnSide = 0;
    this.load = 1;
    this.driving = this.brakeWasHeld = false;
    this.spinRate = this.grabTime = this.airTime = this.railMetres = this.bumpWait = this.catching = 0;
    this.backwards = this.grabbing = this.grabWasHeld = false;
    this.slideWay = 0;
    this.rail = null;
    this.pop = null;
    this.events = [];
  }

  /** Release the legs. A tap is a quick hop, a deep crouch drives for longer. */
  pushOff(charge: number): boolean {
    if (this.pop || (!this.grounded && !this.rail) || this.down > 0) return false;
    const amount = clamp(charge, 0, 1);
    const speed = (1.5 + 1.8 * amount) * (this.gear === 'board' ? 1.2 : 1);
    this.pop = { elapsed: 0, duration: LEG_DRIVE_S * (0.5 + amount * 0.5), speed, x: 0, y: 0, z: 0 };
    return true;
  }

  get pushingOff(): boolean {
    return this.pop !== null;
  }

  /** While the feet still follow the snow the body rises. Accumulate the push
   * along the changing normal. Once over the lip there is nothing left to push on. */
  private extend(dt: number): void {
    const pop = this.pop!;
    const before = pop.elapsed / pop.duration;
    pop.elapsed = Math.min(pop.duration, pop.elapsed + dt);
    const fraction = impulse(pop.elapsed / pop.duration) - impulse(before);
    const { slopeX, slopeZ } = this.rail ? { slopeX: 0, slopeZ: 0 } : this.ground.slopeAt(this.pos.x, this.pos.z);
    const pressure = this.rail ? 0 : clamp((this.load - 1.1) / 0.6, 0, 1);
    const up = pop.speed * fraction * (1 + 0.3 * pressure) / Math.hypot(1, slopeX, slopeZ);
    pop.x -= up * slopeX;
    pop.y += up;
    pop.z -= up * slopeZ;
    if (pop.elapsed < pop.duration && (this.grounded || this.rail)) return;
    if (this.rail) this.endRail();
    else if (this.grounded) this.leaveSnow();
    this.vx += pop.x;
    this.vy += pop.y;
    this.vz += pop.z;
    this.pop = null;
  }

  /** Leaves the snow, or a rail, with a pop of `up` metres a second. */
  jump(up: number): void {
    if ((!this.grounded && !this.rail) || this.down > 0) return;
    this.pop = null;
    const offRail = this.rail !== null;
    if (offRail) this.endRail();
    const { slopeX, slopeZ } = this.ground.slopeAt(this.pos.x, this.pos.z);
    const climb = slopeX * this.vx + slopeZ * this.vz;
    // Snow pressing back (the kick of a ramp, the bottom of a dip) sends the legs up harder.
    const pressed = offRail ? 0 : clamp((this.load - 1.1) / 0.6, 0, 1);
    this.vy = up * (1 + 0.3 * pressed) + (climb > 0 ? climb : climb * 0.4);
    if (!offRail) this.leaveSnow();
    this.y += 0.05;
  }

  /** A running launch from the snow. Opening in free fall has to work with the speed already there. */
  launchWing(): void {
    if (this.down > 0 || (!this.grounded && !this.rail)) return;
    this.jump(4.6);
    if (this.speed < 9) {
      this.vx = Math.sin(this.heading) * 9;
      this.vz = Math.cos(this.heading) * 9;
    }
  }

  /** Whether the snow is about to fall away ahead: the moment to let a held jump go. */
  get atLip(): boolean {
    const v = this.speed;
    if (!this.grounded || this.rail || this.down > 0 || v < 4) return false;
    const { slopeX, slopeZ } = this.ground.slopeAt(this.pos.x, this.pos.z);
    const x = this.pos.x + this.vx * LIP_S;
    const z = this.pos.z + this.vz * LIP_S;
    const straightOn = this.y + (slopeX * this.vx + slopeZ * this.vz) * LIP_S;
    return straightOn - this.ground.heightAt(x, z) > 0.5;
  }

  step(dt: number, input: RideInput, extras: RideExtras): RideEvent[] {
    this.events = [];
    const steps = Math.max(1, Math.ceil(dt / STEP));
    for (let i = 0; i < steps; i++) this.advance(dt / steps, input, extras);
    this.grabWasHeld = input.grab;
    this.brakeWasHeld = input.brake;
    return this.events;
  }

  private advance(dt: number, input: RideInput, extras: RideExtras): void {
    this.bumpWait = Math.max(0, this.bumpWait - dt);
    this.brushWait = Math.max(0, this.brushWait - dt);
    if (this.rail) this.ridingRail(dt, input);
    else if (!this.grounded) this.inAir(dt, input, extras);
    else if (this.down > 0) this.lyingInSnow(dt);
    else this.onSnow(dt, this.pop ? { ...input, grab: false, tuck: false } : input, extras);
    if (this.pop) this.extend(dt);
  }

  // ---- on the snow ----

  private onSnow(dt: number, input: RideInput, extras: RideExtras): void {
    const spec = GEAR[this.gear];
    const board = this.gear === 'board';
    const { groomed, firm: hard } = this.ground.surfaceAt(this.pos.x, this.pos.z);
    const firm = hard * groomed;
    let v = this.speed;

    // Half turn into or out of switch.
    if (input.grab && !this.grabWasHeld && this.pivot === 0 && v < 14) {
      this.pivot = 1e-3;
      this.pivotWay = input.steer > 0 ? -1 : 1;
      this.grabWasHeld = true;
      this.events.push({ type: 'pivot' });
    }
    if (this.pivot > 0) {
      this.pivot += dt / HALF_TURN_S;
      if (this.pivot >= 1) {
        this.pivot = 0;
        this.backwards = !this.backwards;
      }
    }

    // Pulling down inside a turn drives the edges over for a tighter arc; pulled before
    // the turn, or held past it, it brakes.
    const steering = Math.abs(input.steer) > 0.35;
    if (input.brake && !this.brakeWasHeld) {
      this.driving = this.turnHeld > 0.2 && v > 5;
      this.driveFor = DRIVE_S;
      this.brakeWasHeld = true;
    }
    this.driveFor -= dt;
    this.turnHeld = clamp(this.turnHeld + (steering ? dt : -2 * dt), 0, 0.5);
    if (!input.brake || this.turnHeld === 0 || this.driveFor <= 0 || v < 3.5) this.driving = false;
    this.deep += ((this.driving && steering ? 1 : 0) - this.deep) * ease(this.driving ? 8 : 5, dt);
    if (this.deep < 1e-3) this.deep = 0;
    const brake = input.brake && !this.driving;

    // Braking. A board goes across the hill on its heels, or its toes when steered
    // that way. Skis wedge, and go across only when steered at speed.
    const across = brake && v > 0.4 && (board || (Math.abs(input.steer) > 0.35 && v > 4.5));
    if (across && this.slideWay === 0) {
      const heel = this.backwards ? -1 : 1;
      this.slideWay = Math.abs(input.steer) > 0.35 ? -Math.sign(input.steer) : heel;
    } else if (!brake) this.slideWay = 0;
    const slideTo = brake && this.slideWay !== 0 ? this.slideWay : 0;
    this.slide += (slideTo - this.slide) * ease(slideTo ? 7 : 9, dt);
    if (Math.abs(this.slide) < 1e-3) this.slide = 0;
    this.plough = toward(this.plough, !board && brake && this.slideWay === 0 ? 1 : 0, dt * 4);

    // Edges take time to change, a board's more than a ski's.
    this.edge = toward(this.edge, brake && this.slideWay ? -this.slideWay : input.steer, spec.edgeRate * dt);
    // The snow answers a little after the body: in powder the next turn can come before this one has bitten.
    const engaging = this.edge * this.bite >= 0 && Math.abs(this.edge) > Math.abs(this.bite);
    const late = (BITE_S[0] + (BITE_S[1] - BITE_S[0]) * (1 - groomed)) * (engaging ? 1 : 0.5);
    this.bite = this.edge + (this.bite - this.edge) * Math.exp(-dt / late);
    if (Math.abs(this.bite) > 0.25 && Math.sign(this.bite) !== this.turnSide) {
      if (this.turnSide !== 0 && !board && !brake && v > 2.5 && v < 24)
        this.events.push({ type: 'pole', side: this.bite > 0 ? 1 : -1 });
      this.turnSide = Math.sign(this.bite);
    }

    // The line this rider can hold: tight when slow, opening with speed.
    const softness = input.tuck ? 0.75 : 1;
    const driven = 1 + 0.35 * this.deep;
    const rate = Math.min(spec.turn * clamp(v / 6, 0.4, 1.1), (spec.hold * 1.06 * driven) / Math.max(v, 1)) * softness;
    let { fx, fz, along, aside } = this.split();
    // Once the gear is well across the travel, more steering does nothing.
    const slip = v > 2 ? Math.atan2(aside, Math.abs(along)) : 0;
    const overturned = this.bite * slip < 0 ? clamp(1 - (Math.abs(slip) - 0.35) / 0.3, 0, 1) : 1;
    const braking = this.slide !== 0 ? 0.3 : 1;
    const turned = (brake && this.slideWay ? input.steer : this.bite) * rate * overturned * braking;
    this.heading -= turned * (this.backwards ? spec.switchTurn : 1) * this.tuning.turnScale * dt;

    // Gravity down the slope.
    const slope = this.ground.slopeAt(this.pos.x, this.pos.z);
    const steep = slope.slopeX ** 2 + slope.slopeZ ** 2;
    const pull = (G * this.tuning.gravityScale * 1.06) / (1 + steep);
    this.vx -= pull * slope.slopeX * dt;
    this.vz -= pull * slope.slopeZ * dt;

    ({ fx, fz, along, aside } = this.split());

    // A board pushed sideways over the edge it is moving towards stops dead.
    if (board && this.slide === 0 && this.bite * aside > 0 && Math.abs(this.bite) > 0.4 && Math.abs(aside) > 3.4) {
      this.catching += dt;
      if (this.catching > 0.06) {
        this.fall('edge');
        return;
      }
    } else this.catching = 0;

    // Edges resist sideways movement.
    const heel = board && this.onHeel ? 0.88 : 1;
    const carve = spec.hold * driven * (0.55 + 0.45 * Math.abs(this.bite)) * heel * (1 - 0.42 * firm) * (0.72 + 0.28 * groomed);
    const scrape = G * 0.66 * (1 - 0.35 * firm) * (1 + 0.15 * (1 - groomed));
    aside = toward(aside, 0, (carve + (scrape - carve) * Math.abs(this.slide)) * dt);

    // The base resists far less.
    const drag = (input.tuck ? 0.0034 : 0.0072) * this.tuning.dragScale + (1 - groomed) * 0.013;
    const glide = G * (0.012 + 0.018 * (1 - firm) + (1 - groomed) * 0.055);
    const wedge = G * 0.34 * this.plough * (1 - 0.3 * firm) * clamp(1.25 - v / 22, 0.45, 1);
    // Held across the hill, a board or skis must not creep along it.
    const held = G * 0.3 * Math.abs(this.slide);
    along = toward(along, 0, (glide + wedge + held + Math.abs(this.bite) * 0.35 * (1 + this.deep) + drag * along * along) * dt);
    if (input.boost) along += Math.sign(along || 1) * 3.2 * this.tuning.boostStrength * dt;
    if (extras.suit) along += Math.sign(along || 1) * 0.7 * dt;

    // Along the flat: pole pushes on skis, one foot out on a board.
    if (input.tuck && !brake && v < spec.pushUpTo && along > -0.2) {
      const before = this.push;
      this.push += dt / spec.pushPeriod;
      if (this.push >= 1) this.push -= 1;
      if (before === 0 || this.push < before) this.events.push({ type: 'push' });
      this.push = Math.max(this.push, 1e-3);
      if (this.push < 0.5) along += 2 * spec.pushAccel * dt;
    } else this.push = 0;

    const rx = -fz;
    const rz = fx;
    this.vx = fx * along + rx * aside;
    this.vz = fz * along + rz * aside;
    v = this.speed;
    if (v > MAX_SPEED) this.speed = MAX_SPEED;

    // Slid back past a standstill: now riding the other way round.
    if (this.slide === 0 && along < -1.2) {
      this.heading += Math.PI;
      this.backwards = !this.backwards;
      this.edge = -this.edge;
      this.bite = -this.bite;
    }

    const climbing = this.vy;
    this.move(dt, 1);
    this.followSnow(dt, input.tuck);
    this.load += (clamp(1 + (this.vy - climbing) / dt / G, 0, 3) - this.load) * ease(14, dt);
    if (this.grounded) this.hitTree(dt);
  }

  /** Splits the speed into along and across the gear (positive to its right). */
  private split(axis = this.heading + this.slide * SLIDE_ANGLE): { fx: number; fz: number; along: number; aside: number } {
    const fx = Math.sin(axis);
    const fz = Math.cos(axis);
    return { fx, fz, along: this.vx * fx + this.vz * fz, aside: -this.vx * fz + this.vz * fx };
  }

  private move(dt: number, scale: number): void {
    const x = this.pos.x + this.vx * scale * dt;
    const z = this.pos.z + this.vz * scale * dt;
    const held = this.ground.clamp({ x, z });
    if (held.x !== x || held.z !== z) {
      this.vx *= 1 - 4 * dt;
      this.vz *= 1 - 4 * dt;
    }
    this.pos = { x: held.x, z: held.z };
  }

  /** Stays on the snow until it drops away faster than the rider falls. */
  private followSnow(dt: number, absorbing: boolean): void {
    const snow = this.ground.heightAt(this.pos.x, this.pos.z);
    this.vy -= G * this.tuning.gravityScale * dt;
    const free = this.y + this.vy * dt;
    if (free <= snow) {
      const { slopeX, slopeZ } = this.ground.slopeAt(this.pos.x, this.pos.z);
      this.y = snow;
      this.vy = slopeX * this.vx + slopeZ * this.vz;
      this.gap = 0;
      return;
    }
    this.y = free;
    this.gap = free - snow;
    // Knees take up a small dip; a tucked rider's take up more.
    if (this.gap > (absorbing ? 0.34 : 0.16)) this.leaveSnow();
  }

  private leaveSnow(): void {
    this.grounded = false;
    this.gap = 0;
    this.spin = this.slide * SLIDE_ANGLE + this.turned;
    this.slide = this.pivot = this.push = this.plough = 0;
    this.slideWay = 0;
    this.spinRate = this.airTime = this.grabTime = 0;
    this.events.push({ type: 'takeoff' });
  }

  private hitTree(dt: number): void {
    const tree = this.ground.treeAt(this.pos.x, this.pos.z, BOUGHS_M, this.grounded ? undefined : this.y);
    if (!tree) return;
    const dx = this.pos.x - tree.x;
    const dz = this.pos.z - tree.z;
    const d = Math.max(1e-3, Math.hypot(dx, dz));
    const right = dx * Math.cos(this.heading) - dz * Math.sin(this.heading);
    if (d >= tree.reach) {
      // In among the branches: they drag, more the deeper in.
      const hard = 1 - (d - tree.reach) / BOUGHS_M;
      const v = this.speed;
      if (v < 2) return;
      this.speed = v - Math.min(v, 2.4 * hard * dt);
      if (this.brushWait > 0 || this.bumpWait > 0) return;
      this.brushWait = 0.4;
      // The first touch is always light. Estimate how deep this pass will go before
      // the next sound, so a glancing brush and a jacket full of needles differ.
      const t = clamp(-(dx * this.vx + dz * this.vz) / (v * v), 0, 0.15);
      const near = Math.hypot(dx + this.vx * t, dz + this.vz * t);
      const depth = clamp(1 - (near - tree.reach) / BOUGHS_M, 0, 1);
      const side = clamp(right / Math.max(tree.reach, 0.01), -1, 1);
      this.events.push({ type: 'brush', side, hard: tree.bare ? depth * 0.35 : depth });
      return;
    }
    this.pos = { x: tree.x + (dx / d) * (tree.reach + 0.05), z: tree.z + (dz / d) * (tree.reach + 0.05) };
    if (this.grounded) this.y = this.ground.heightAt(this.pos.x, this.pos.z);
    const into = -(this.vx * dx + this.vz * dz) / d;
    if (into <= 0.5 || this.bumpWait > 0) {
      // Stopped against it: shuffle round on the side the slope goes, not be held there by the hill.
      if (this.grounded && this.speed < 1.5) {
        const { slopeX, slopeZ } = this.ground.slopeAt(this.pos.x, this.pos.z);
        const way = (dz * slopeX - dx * slopeZ) / d > 0 ? 1 : -1;
        this.vx += (-dz / d) * way * 3 * dt;
        this.vz += (dx / d) * way * 3 * dt;
      }
      return;
    }
    this.bumpWait = 0.7;
    const hit: TreeHit = { impact: into, side: clamp(right / d, -1, 1), bare: tree.bare };
    this.vx = this.vx * 0.35 + (dx / d) * 1.2;
    this.vz = this.vz * 0.35 + (dz / d) * 1.2;
    if (this.grounded && into > 6 && this.tuning.falls) this.fall('tree', { tree: hit });
    else this.events.push({ type: 'bump', cause: 'tree', tree: hit });
  }

  // ---- in the air ----

  /** Lift turns the velocity towards level. Banking diverts part of it into the turn.
   * The wing carries at lower speeds than the suit, but has much more drag. */
  private glide(dt: number, input: RideInput, wing: boolean): void {
    this.opening += (1 - this.opening) * ease(wing ? 7 : 10, dt);
    this.pitch += ((input.brake ? 1 : input.tuck ? -1 : 0) - this.pitch) * ease(6, dt);
    this.edge += (input.steer - this.edge) * ease(wing ? 5 : 7, dt);

    const horizontal = this.speed;
    const speed = Math.hypot(horizontal, this.vy);
    if (speed < 0.01) return;
    const bank = this.edge * (wing ? 0.86 : 1.04);
    const flare = Math.max(0, this.pitch);
    const dive = Math.max(0, -this.pitch);
    const pressure = speed * speed / (speed * speed + (wing ? 36 : 225));
    const control = flare * clamp((horizontal - 5) / 7, 0, 1) - dive;
    const lift = G * this.opening * pressure * clamp(1.06 + 0.62 * control - 0.075 * this.vy, 0, 2.6);
    const turn = -lift * Math.sin(bank) / Math.max(6, horizontal) * this.tuning.turnScale * dt;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    [this.vx, this.vz] = [this.vx * c + this.vz * s, this.vz * c - this.vx * s];
    this.heading += turn;

    // Rotate rather than adding an upward impulse. Flaring spends speed, and
    // holding it until the wing slows leaves too little pressure to keep climbing.
    const angle = lift * Math.cos(bank) * dt / speed;
    const drag = (wing ? 0.008 : 0.003) * (1 + 1.6 * flare - 0.45 * dive + 0.45 * bank * bank);
    const retained = Math.exp(-drag * this.tuning.dragScale * speed * dt);
    this.speed = clamp((horizontal * Math.cos(angle) - this.vy * Math.sin(angle)) * retained, 0, MAX_SPEED);
    this.vy = (this.vy * Math.cos(angle) + horizontal * Math.sin(angle)) * retained;
  }

  private inAir(dt: number, input: RideInput, extras: RideExtras): void {
    const spec = GEAR[this.gear];
    this.airTime += dt;
    const flying = extras.wing || extras.suit;
    if (flying) {
      this.glide(dt, input, extras.wing);
      this.spinRate *= 1 - ease(8, dt);
    } else {
      this.pitch = this.opening = 0;
      const v = this.speed;
      this.speed = clamp(v - 0.003 * v * v * dt, 0, MAX_SPEED);
      this.edge = toward(this.edge, 0, spec.edgeRate * dt);
      this.spinRate += (-input.steer * spec.spin - this.spinRate) * ease(input.steer ? 7 : 9, dt);
    }
    this.spin += this.spinRate * dt;
    if (flying || Math.abs(input.steer) < 0.2) {
      // The lines also straighten a partial spin, even while steering the wing.
      this.spin = toward(this.spin, Math.round(this.spin / Math.PI) * Math.PI, 3.6 * dt);
    }
    this.grabbing = input.grab;
    if (input.grab) this.grabTime += dt;

    this.move(dt, 1);
    this.vy -= G * this.tuning.gravityScale * dt;
    this.y += this.vy * dt;

    if (!flying && this.catchRail()) return;
    if (flying) this.hitTree(dt);
    const snow = this.ground.heightAt(this.pos.x, this.pos.z);
    if (this.y <= snow) this.land(snow, extras);
  }

  private land(snow: number, extras: RideExtras): void {
    this.pitch = this.opening = 0;
    const { slopeX, slopeZ } = this.ground.slopeAt(this.pos.x, this.pos.z);
    const alongSlope = slopeX * this.vx + slopeZ * this.vz;
    const impact = (alongSlope - this.vy) / Math.hypot(1, slopeX, slopeZ);
    const halves = Math.round(this.spin / Math.PI);
    const off = this.spin - halves * Math.PI;
    // A clean 180 is aligned, just like a straight landing. Use the same axis as the ensuing skid.
    const touchdown = { impact, airTime: this.airTime, across: this.split(this.heading + off).aside };
    const grabbed = this.grabTime > 0.25;
    this.y = snow;
    this.vy = alongSlope;
    this.grounded = true;
    this.grabbing = false;
    this.spin = this.spinRate = this.grabTime = 0;
    if (halves % 2) this.backwards = !this.backwards;
    if (this.tuning.falls && this.speed > 2.5 && Math.abs(off) > GEAR[this.gear].landing) {
      this.fall('landing', { touchdown });
      return;
    }
    if (this.tuning.falls && impact > 12.5) {
      this.fall('impact');
      return;
    }
    // What was left of the turn is scrubbed off as a skid.
    this.slide = clamp(off / SLIDE_ANGLE, -1, 1);
    // Landing hard costs speed: the gear is driven in, deeper in soft snow.
    const { groomed } = this.ground.surfaceAt(this.pos.x, this.pos.z);
    const driven = 0.16 * Math.max(0, impact - 2.5) ** 1.15 * (1.35 - 0.5 * groomed);
    this.speed = this.speed * (extras.suit ? 1 : 0.98) - Math.min(this.speed * 0.3, driven);
    this.load = 1 + clamp(impact / 4, 0, 2);
    this.events.push({
      type: 'land',
      spinDeg: Math.abs(halves) * 180,
      grabbed,
      switched: halves % 2 !== 0,
      ...touchdown,
    });
  }

  // ---- rails ----

  private catchRail(): boolean {
    if (this.vy > 1.5) return false;
    for (const rail of this.ground.rails) {
      const dx = rail.b.x - rail.a.x;
      const dz = rail.b.z - rail.a.z;
      const len = Math.hypot(dx, dz);
      const t = ((this.pos.x - rail.a.x) * dx + (this.pos.z - rail.a.z) * dz) / (len * len);
      if (t < -0.03 || t > 0.97) continue;
      const off = Math.hypot(this.pos.x - rail.a.x - dx * t, this.pos.z - rail.a.z - dz * t);
      const top = rail.a.y + (rail.b.y - rail.a.y) * t;
      if (off > 0.5 || this.y > top + 0.12 || this.y < top - 0.3) continue;
      const v = this.speed;
      const along = (this.vx * dx + this.vz * dz) / len;
      if (v < 1.5 || Math.abs(along) < v * 0.6) continue;
      const way = Math.sign(along);
      this.rail = rail;
      this.railMetres = 0;
      this.heading = Math.atan2(dx * way, dz * way);
      this.vx = (dx / len) * along;
      this.vz = (dz / len) * along;
      this.pos = { x: rail.a.x + dx * t, z: rail.a.z + dz * t };
      this.y = top;
      this.vy = ((rail.b.y - rail.a.y) / len) * along;
      this.spinRate = 0;
      this.grabbing = false;
      this.events.push({ type: 'rail' });
      return true;
    }
    return false;
  }

  private ridingRail(dt: number, input: RideInput): void {
    const { a, b } = this.rail!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const tilt = (b.y - a.y) / len;
    let along = (this.vx * dx + this.vz * dz) / len;
    along -= G * tilt * dt;
    along = toward(along, 0, G * 0.05 * dt);
    this.vx = (dx / len) * along;
    this.vz = (dz / len) * along;
    this.vy = tilt * along;
    this.pos = { x: this.pos.x + this.vx * dt, z: this.pos.z + this.vz * dt };
    this.railMetres += Math.abs(along) * dt;
    // Steering turns the gear across the rail; letting go brings it back in line.
    const square = Math.round(this.spin / Math.PI) * Math.PI;
    this.spin = toward(this.spin, square - input.steer * (Math.PI / 2) * 0.98, 7 * dt);
    this.edge = 0;
    const t = ((this.pos.x - a.x) * dx + (this.pos.z - a.z) * dz) / (len * len);
    this.y = a.y + (b.y - a.y) * t;
    if (t < 0 || t > 1 || Math.abs(along) < 0.3) this.endRail();
  }

  private endRail(): void {
    this.rail = null;
    this.grounded = false;
    this.airTime = this.grabTime = 0;
    this.events.push({ type: 'rail-end', metres: this.railMetres });
  }

  // ---- falls ----

  private fall(cause: FallCause, contact: { tree?: TreeHit; touchdown?: Touchdown } = {}): void {
    if (this.down > 0) return;
    if (!this.tuning.falls) {
      this.speed *= 0.5;
      this.catching = 0;
      this.events.push({ type: 'bump', cause });
      return;
    }
    this.pop = null;
    this.down = DOWN_S;
    this.edge = this.slide = this.plough = this.push = this.pivot = this.catching = 0;
    this.bite = this.deep = this.turnHeld = 0;
    this.driving = false;
    this.slideWay = 0;
    this.speed *= 0.7;
    this.events.push({ type: 'fall', cause, ...contact });
  }

  private lyingInSnow(dt: number): void {
    const { slopeX, slopeZ } = this.ground.slopeAt(this.pos.x, this.pos.z);
    this.vx -= G * slopeX * dt;
    this.vz -= G * slopeZ * dt;
    const v = this.speed;
    this.speed = toward(v, 0, G * 0.62 * dt);
    this.move(dt, 1);
    this.y = this.ground.heightAt(this.pos.x, this.pos.z);
    this.vy = 0;
    this.down = Math.max(0, this.down - dt);
    // Still sliding fast: stay down a little longer.
    if (this.down === 0 && this.speed > 4) this.down = 0.1;
    if (this.down === 0) {
      this.speed = Math.min(this.speed, 1);
      this.events.push({ type: 'up' });
    }
  }
}
