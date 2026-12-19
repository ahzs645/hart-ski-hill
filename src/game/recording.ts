/**
 * The ride just made, as it is recorded and shown again: moments in time, anywhere between two of them, and where a
 * camera beside the run would stand to film them. Numbers only.
 */

import type { LiftSeat, Point3 } from './rideRenderer';
import type { Touchdown, TreeHit } from './riding';

/** What the body has just felt, and how many seconds ago, for the figure to answer (`RiderPose`). */
export interface Felt {
  airTime: number;
  airLeft: number;
  impact: number;
  /** One sound per contact, including a sideways fall that has no successful landing pose. */
  touchdown?: Touchdown;
  landed: number;
  pole: number;
  poled: number;
  brush: number;
  brushed: number;
  brushDepth?: number;
  /** The same object across frames until the next strike, so slow motion plays it once. */
  tree?: TreeHit;
}

/** One moment of a ride: what is recorded, replayed, and put back afterwards. */
export interface Moment {
  /** The hill's clock. */
  clock: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  turned: number;
  slide: number;
  plough: number;
  push: number;
  down: number;
  lean: number;
  tuck: number;
  grounded: boolean;
  backwards: boolean;
  grabbing: boolean;
  wing: boolean;
  pitch: number;
  suit: boolean;
  windup: number;
  bite: number;
  deep: number;
  weight: number;
  onRail: boolean;
  /** On a lift. */
  seat?: LiftSeat;
  felt: Felt;
}

const RECORD_EVERY_S = 1 / 24;
/** The last five minutes are kept. */
const KEPT_S = 300;
/** Further apart than this between two moments, the rider was put somewhere else: nothing lies between. */
const PUT_M = 6;

export class Recording {
  private moments: Moment[] = [];

  get count(): number {
    return this.moments.length;
  }

  get start(): number {
    return this.moments[0]?.clock ?? 0;
  }

  get end(): number {
    return this.moments[this.moments.length - 1]?.clock ?? 0;
  }

  clear(): void {
    this.moments = [];
  }

  /** Keeps a moment if it is time for one. */
  add(clock: number, moment: () => Moment): void {
    if (this.moments.length > 0 && clock - this.end < RECORD_EVERY_S) return;
    this.moments.push(moment());
    // A block at a time: the list is moved along once in a while, not at every moment.
    if (clock - this.start > KEPT_S + 10) this.moments = this.moments.filter((m) => clock - m.clock <= KEPT_S);
  }

  /** The ride at a time, held to what was recorded; null with nothing recorded. */
  at(clock: number): Moment | null {
    const { moments } = this;
    if (moments.length === 0) return null;
    let low = 0;
    let high = moments.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (moments[middle].clock <= clock) low = middle;
      else high = middle - 1;
    }
    const a = moments[low];
    const b = moments[low + 1];
    if (!b || clock <= a.clock) return a;
    return between(a, b, (clock - a.clock) / Math.max(1e-6, b.clock - a.clock));
  }
}

/** The moment a share `t` of the way from one recorded moment to the next. */
export function between(a: Moment, b: Moment, t: number): Moment {
  if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > PUT_M) return a;
  // Counters that wrap or reset between two moments hold still instead of unwinding.
  const mix = (from: number, to: number, reset = Infinity) => (Math.abs(to - from) > reset ? from : from + (to - from) * t);
  // Along a curve that leaves one moment and meets the next at the speeds recorded: slow motion shows no corners.
  const seconds = b.clock - a.clock;
  const t2 = t * t;
  const t3 = t2 * t;
  const bend = (p: number, v: number, q: number, w: number) =>
    (2 * t3 - 3 * t2 + 1) * p + (t3 - 2 * t2 + t) * v * seconds + (3 * t2 - 2 * t3) * q + (t3 - t2) * w * seconds;
  // A fall or a landing changes a speed at once, and a curve made from both would swing wide: those go straight.
  const steady = Math.hypot(b.vx - a.vx, b.vy - a.vy, b.vz - a.vz) < 3;
  const path = (p: number, v: number, q: number, w: number) => (steady ? bend(p, v, q, w) : mix(p, q));
  return {
    ...a,
    clock: mix(a.clock, b.clock),
    x: path(a.x, a.vx, b.x, b.vx),
    y: mix(a.y, b.y),
    z: path(a.z, a.vz, b.z, b.vz),
    vx: mix(a.vx, b.vx),
    vy: mix(a.vy, b.vy),
    vz: mix(a.vz, b.vz),
    heading: mix(a.heading, b.heading, 2),
    turned: mix(a.turned, b.turned, 2),
    slide: mix(a.slide, b.slide),
    plough: mix(a.plough, b.plough),
    push: mix(a.push, b.push, 0.5),
    lean: mix(a.lean, b.lean),
    pitch: mix(a.pitch, b.pitch),
    tuck: mix(a.tuck, b.tuck),
    down: mix(a.down, b.down, 0.5),
    windup: mix(a.windup, b.windup, 0.5),
    bite: mix(a.bite, b.bite),
    deep: mix(a.deep, b.deep),
    weight: mix(a.weight, b.weight),
    ...(a.seat && b.seat ? { seat: { ...a.seat, bar: mix(a.seat.bar, b.seat.bar) } } : {}),
    felt: {
      ...a.felt,
      airTime: mix(a.felt.airTime, b.felt.airTime, 0.5),
      airLeft: mix(a.felt.airLeft, b.felt.airLeft, 0.5),
      landed: mix(a.felt.landed, b.felt.landed, 0.5),
      poled: mix(a.felt.poled, b.felt.poled, 0.5),
      brushed: mix(a.felt.brushed, b.felt.brushed, 0.5),
    },
  };
}

/** How long each camera beside the run films before the next takes over, seconds. */
const SHOT_S = 4.5;

export interface Shot {
  eye: Point3;
  target: Point3;
  fovDegrees: number;
}

/**
 * The camera beside the run at a time: each stands still, a little ahead of where the rider will be half-way through
 * its turn, on one side and then the other, out of the trees, and follows the rider past with a lens that keeps them
 * about the same size. `open` says whether a place is clear of trees.
 */
export function besideTheRun(
  recording: Recording,
  clock: number,
  { open, snowAt }: { open: (x: number, z: number) => boolean; snowAt: (x: number, z: number) => number },
): Shot | null {
  const rider = recording.at(clock);
  if (!rider) return null;
  const turn = Math.floor((clock - recording.start) / SHOT_S);
  const filmed = recording.at(recording.start + (turn + 0.6) * SHOT_S)!;
  const fast = Math.hypot(filmed.vx, filmed.vz);
  const [fx, fz] = fast > 1 ? [filmed.vx / fast, filmed.vz / fast] : [Math.sin(filmed.heading), Math.cos(filmed.heading)];
  const first = turn % 2 === 0 ? 1 : -1;
  let eye: Point3 | null = null;
  for (const [side, out, along] of [
    [first, 6, 4], [-first, 6, 4], [first, 4, 7], [-first, 4, 7], [first, 3, 1], [-first, 3, 1], [first, 1.6, 10],
  ]) {
    const x = filmed.x - fz * side * out + fx * along;
    const z = filmed.z + fx * side * out + fz * along;
    const clear = open(x, z) && [0.35, 0.7].every((t) => open(x + (filmed.x - x) * t, z + (filmed.z - z) * t));
    if (!eye || clear) eye = { x, y: snowAt(x, z) + (turn % 3 === 1 ? 0.7 : 1.6), z };
    if (clear) break;
  }
  const target = { x: rider.x, y: rider.y + 0.95, z: rider.z };
  const away = Math.hypot(target.x - eye!.x, target.y - eye!.y, target.z - eye!.z);
  return { eye: eye!, target, fovDegrees: Math.min(58, Math.max(16, (2 * Math.atan(3.4 / Math.max(1, away)) * 180) / Math.PI)) };
}
