/**
 * A ride up a lift, from the board at the bottom to clear snow at the top: the rider waits for the next chair, cabin or
 * bar, goes up with it, and is set down facing out. Where they are is read off the lift itself (`LiftLine.carrier`) at
 * the hill's clock, so the rider and what carries them cannot part. Numbers only.
 */

import type { LiftSeat, Point3 } from './rideRenderer';
import type { RideGround } from './riding';
import type { Vec2 } from '../hill/types';
import type { Carrier, LiftLine } from './world/lifts/liftLine';

/** A rider's feet hang this far under the rope on a chair, and stand this far under it in a cabin: `world/lifts/models.ts` is built to them. */
export const CHAIR_FEET_M = 4.4;
export const CABIN_FLOOR_M = 4.3;
/** Where a rider sits: to the left of a chair's middle, in a place and not between two; on a cabin's back bench. */
const IN_CHAIR = { left: 0.26, ahead: 0 };
const IN_CABIN = { left: 0, ahead: -0.5 };
/** How far behind its grip a bar tows a rider. */
const TOW_M = 2.6;
/** Where a rider waits, out of the way of the chairs going by: this far outside the rope and short of the line. */
const ASIDE = { right: 1.9, back: 1.6 };
/** Seconds it takes to step onto the line once the chair before has gone by. */
const STEP_S = 1.4;
/** Seconds to get ready at the bottom before a chair may be taken, to sit down, and to glide clear at the top, longer for a far exit. */
const READY_S = 1.5;
const SIT_S = { chair: 0.7, gondola: 1.3 };
const CLEAR_S = 2.6;
const CLEAR_MPS = 3;
/** The safety bar comes down this long after sitting down, and goes up this long before the top, over this long. */
const BAR_S = { after: 3, before: 9, over: 1.4 };

export interface LiftPlace extends Point3 {
  heading: number;
  speed: number;
  seat: LiftSeat;
  /** At the top and clear of the lift. */
  over: boolean;
}

const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};
const turnTo = (from: number, to: number, t: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * t;

export class LiftRide {
  readonly name: string;
  /** Minutes from the bottom to the top. */
  readonly minutes: number;
  private readonly wait: Point3 & { heading: number };
  private readonly aside: Point3;
  private readonly drop: Point3 & { heading: number };
  /** Where the rider is set down: clear of the station and of trees, on easy snow. */
  readonly exit: Point3 & { heading: number };
  private readonly carrier: number;
  /** The clock when the rider is taken up, and when they are set down. */
  private readonly from: number;
  private readonly until: number;
  private readonly now = {} as Carrier;

  constructor(
    readonly line: LiftLine,
    private readonly index: number,
    private readonly ground: Pick<RideGround, 'heightAt' | 'slopeAt' | 'treeAt'>,
    clock: number,
  ) {
    this.name = line.name;
    const carpet = line.kind === 'carpet';
    const stand = (end: 'bottom' | 'top', right = 0, back = 0) => {
      const at = line[end];
      const p = line.at(at.step - back, line.half + right);
      const snow = ground.heightAt(p.x, p.z);
      return { x: p.x, y: line.kind === 'chair' || line.kind === 'gondola' ? Math.max(snow, at.floor) : snow, z: p.z, heading: Math.atan2(p.tx, p.tz) };
    };
    // A cabin is stepped into from the side; a chair comes from behind.
    this.wait = line.kind === 'gondola' ? stand('bottom', ASIDE.right) : stand('bottom');
    this.aside = carpet || line.kind === 'gondola' ? this.wait : stand('bottom', ASIDE.right, ASIDE.back);
    this.drop = stand('top');
    this.exit = this.findExit();
    if (carpet) {
      this.carrier = -1;
      this.from = clock + READY_S;
      this.until = this.from + line.lengthM / line.speed;
    } else {
      const { carrier, arrives } = line.next(clock + READY_S);
      this.carrier = carrier;
      this.from = arrives;
      const late = line.kind === 'drag' ? TOW_M / line.speed : 0;
      this.until = arrives + line.secondsAt(line.getOff) - line.secondsAt(line.getOn) + late;
    }
    this.minutes = (this.until - this.from) / 60;
  }

  /** Hanging from the rope, where there is no getting off. */
  aloft(clock: number): boolean {
    return (this.line.kind === 'chair' || this.line.kind === 'gondola') && clock >= this.from && clock < this.until;
  }

  waiting(clock: number): boolean {
    return clock < this.from;
  }

  /** Where the rider is at a time. */
  at(clock: number): LiftPlace {
    const { wait, line, index, carrier } = this;
    const seat = (kind: LiftSeat['kind'], bar = 0): LiftSeat => ({ kind, lift: index, carrier: kind === 'stand' ? -1 : carrier, bar });
    if (clock < this.from) {
      const { aside } = this;
      const on = smooth(1 - (this.from - clock) / STEP_S);
      const mix = (a: number, b: number) => a + (b - a) * on;
      return { x: mix(aside.x, wait.x), y: mix(aside.y, wait.y), z: mix(aside.z, wait.z), heading: wait.heading, speed: 0, seat: seat('stand'), over: false };
    }
    if (clock >= this.until) return this.clearing(clock);
    const gone = clock - this.from;
    if (line.kind === 'carpet') {
      const p = line.at(gone * line.speed);
      return { x: p.x, y: this.ground.heightAt(p.x, p.z) + 0.11, z: p.z, heading: Math.atan2(p.tx, p.tz), speed: line.speed, seat: seat('stand'), over: false };
    }
    const c = line.carrier(carrier, clock, this.now);
    const [s, k] = [Math.sin(c.heading), Math.cos(c.heading)];
    if (line.kind === 'drag') {
      // The cord runs out before it pulls.
      const pulled = (c.x - wait.x) * s + (c.z - wait.z) * k - TOW_M - 0.3;
      const along = (pulled + Math.sqrt(pulled * pulled + 1)) / 2;
      const [x, z] = [wait.x + s * along, wait.z + k * along];
      return { x, y: this.ground.heightAt(x, z), z, heading: c.heading, speed: line.speed * smooth((pulled + 1) / 2), seat: seat('tow'), over: false };
    }
    const cabin = line.kind === 'gondola';
    const { left, ahead } = cabin ? IN_CABIN : IN_CHAIR;
    const under = cabin ? CABIN_FLOOR_M : CHAIR_FEET_M;
    // Hung from the grip, rocking with it.
    const [rock, level] = [Math.sin(c.swing), Math.cos(c.swing)];
    const on = ahead * level + under * rock;
    const hung = { x: c.x + k * left + s * on, y: c.y - under * level + ahead * rock, z: c.z - s * left + k * on };
    const sat = smooth(gone / SIT_S[line.kind === 'gondola' ? 'gondola' : 'chair']);
    const bar = cabin ? 0 : smooth((gone - BAR_S.after) / BAR_S.over) * smooth((this.until - clock - BAR_S.before) / BAR_S.over);
    return {
      x: wait.x + (hung.x - wait.x) * sat, y: wait.y + (hung.y - wait.y) * sat, z: wait.z + (hung.z - wait.z) * sat,
      heading: c.heading, speed: c.speed, seat: seat(cabin ? 'cabin' : 'chair', bar), over: false,
    };
  }

  /** Off at the top: along a curve to the exit, down off the platform, coming to rest. */
  private clearing(clock: number): LiftPlace {
    const { drop, exit } = this;
    const from = { ...drop, ...this.leaves() };
    const long = Math.hypot(exit.x - from.x, exit.z - from.z);
    const seconds = Math.max(CLEAR_S, long / CLEAR_MPS);
    const t = Math.min(1, (clock - this.until) / seconds);
    const u = t * (2 - t);
    const way = { x: Math.sin(from.heading) * long * 0.5, z: Math.cos(from.heading) * long * 0.5 };
    const along = (a: number, b: number, c: number) => a * (1 - u) ** 2 + 2 * b * u * (1 - u) + c * u * u;
    const x = along(from.x, from.x + way.x, exit.x);
    const z = along(from.z, from.z + way.z, exit.z);
    const snow = this.ground.heightAt(x, z);
    const lead = from.y - this.ground.heightAt(from.x, from.z);
    return {
      x, y: snow + lead * (1 - smooth(u * 1.6)), z,
      heading: turnTo(from.heading, exit.heading, smooth(u)),
      speed: ((2 * long) / seconds) * (1 - t),
      seat: { kind: 'stand', lift: this.index, carrier: -1, bar: 0 },
      over: t >= 1,
    };
  }

  /** Where the lift had brought the rider when it let go. */
  private leaves(): Vec2 & { y: number } {
    const { x, y, z } = this.at(this.until - 1e-6);
    return { x, y, z };
  }

  /** Looks round the top, ahead first and then to either side, for easy snow clear of trees and walls. */
  private findExit(): Point3 & { heading: number } {
    const { drop, ground, line } = this;
    const walls = line.top.outline;
    let best = { cost: Infinity, x: drop.x, z: drop.z, heading: drop.heading };
    for (const away of [10, 14, 19, 25, 32]) {
      // To the rider's right first: the rope comes down on the left.
      for (const turn of [0, -0.4, 0.4, -0.8, 0.8, -1.2, 1.2, -1.6, 1.6]) {
        const heading = drop.heading + turn;
        const x = drop.x + Math.sin(heading) * away;
        const z = drop.z + Math.cos(heading) * away;
        const { slopeX, slopeZ } = ground.slopeAt(x, z);
        const steep = Math.hypot(slopeX, slopeZ);
        const step = Math.abs(ground.heightAt(x, z) - drop.y);
        let cost = Math.abs(turn) * 0.8 + (turn > 0 ? 0.3 : 0) + away * 0.06 + Math.max(0, steep - 0.12) * 12 + Math.max(0, step - away * 0.1) * 1.5;
        for (const part of [0.5, 0.75, 1]) if (ground.treeAt(drop.x + (x - drop.x) * part, drop.z + (z - drop.z) * part, 1.2)) cost += 6;
        if (walls && insideOrBy(x, z, walls, 3)) cost += 20;
        if (cost < best.cost) best = { cost, x, z, heading };
      }
    }
    return { x: best.x, y: ground.heightAt(best.x, best.z), z: best.z, heading: best.heading };
  }
}

/** Whether a place is inside an outline or within `reach` metres of it. */
export function insideOrBy(x: number, z: number, ring: readonly Vec2[], reach: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[j], ring[i]];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    if (Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < reach) return true;
  }
  return inside;
}
