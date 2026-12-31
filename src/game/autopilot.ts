/**
 * Somebody else at the controls: rides down a run, or along a planned route, by the same few inputs a player has. The
 * physics are the ride's own, so what is watched can be ridden. No two turns are alike: each has a length and a width
 * of its own, some are left out, and speed is lost in short checks, as First Tracks' skier has it (src/film/ride.py,
 * the turn plan and `skid`; MIT, Copyright (c) 2026 Robin Witzner, NOTICE.md). The same line is ridden the same way
 * every time: chance here is a fixed list. Numbers only.
 */

import type { Hill } from '../hill/loadHill';
import type { SkiRoute } from '../hill/router';
import type { RunInfo, Vec2 } from '../hill/types';
import { groomingOf } from '../hill/grooming';
import type { RideGround, RideInput } from './riding';

/** A piece of the way: ridden, ridden up on a lift, or gone on foot. */
export interface WatchLeg {
  kind: 'ride' | 'lift' | 'foot';
  line: Vec2[];
  liftId?: string;
  /** Room each side of the line, metres. */
  halfWidthM: number;
  /** What it is ridden at when nothing is in the way, m/s. */
  pace: number;
}

export interface Watched {
  pos: Vec2;
  heading: number;
  vx: number;
  vz: number;
  speed: number;
  grounded: boolean;
  down: number;
  /** Gear across the travel: a check under way. */
  slide: number;
}

/** What to do now: steer, wait for a lift, be put further on (over ground no skis go up), or stop: it is over. */
export type Next =
  | { kind: 'input'; input: RideInput }
  | { kind: 'lift'; id: string }
  | { kind: 'put'; x: number; z: number; heading: number; why: 'foot' | 'stuck' }
  | { kind: 'over' };

const PACE: Record<string, number> = { easy: 11.5, intermediate: 14, advanced: 14.5, expert: 13 };
/** Sideways hold counted on in a bend, m/s²: well inside what the gear has. */
const BEND_HOLD = 5;
/** Slowing down for the end, m/s². */
const EASE_OFF = 1.7;
/** Sideways faster than this, a board's edge catches in the snow it moves towards (`riding.ts`), m/s. */
const CATCHES_MPS = 2;
/** How far ahead the way is looked over for trees, and in what steps, seconds. */
const SEES_S = 2.2;
const STEP_S = 0.15;
/** Stood still this long though the way goes on, seconds. */
const STUCK_S = 5;
/** Parts of one run mapped apart: the next begins within this of the end of the last, metres. */
const JOINS_M = 45;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** The same number from 0 to 1 for the same whole number. */
const chance = (n: number) => {
  const s = Math.sin(n * 91.17 + 4.7) * 43758.5453;
  return s - Math.floor(s);
};

/** The way down a run, on into the next part of it where it is mapped in several. */
export function legsOfRun(hill: Pick<Hill, 'runs'>, runId: string): WatchLeg[] {
  const legs: WatchLeg[] = [];
  let run = hill.runs.find((r) => r.id === runId);
  const done = new Set<string>();
  while (run && !done.has(run.id)) {
    done.add(run.id);
    legs.push(ridden(run));
    const end = run.local[run.local.length - 1];
    const { displayName }: RunInfo = run;
    run = hill.runs.find((r) => !done.has(r.id) && r.displayName === displayName && Math.hypot(r.local[0].x - end.x, r.local[0].z - end.z) < JOINS_M);
  }
  return legs;
}

function ridden(run: RunInfo, line = run.local): WatchLeg {
  const pace = PACE[run.difficulty] ?? 12;
  return { kind: 'ride', line, halfWidthM: run.gladed ? 1.4 : groomingOf(run).halfWidthM, pace: run.gladed ? Math.min(pace, 8) : pace };
}

/** The way along a planned route: its runs, its lifts, and what lies between. */
export function legsOfRoute(hill: Pick<Hill, 'runs'>, route: SkiRoute): WatchLeg[] {
  // The ride starts at the first run or lift (`rideAlongRoute`).
  const first = route.steps.findIndex((step) => step.kind === 'run' || step.kind === 'lift');
  return route.steps.slice(Math.max(0, first)).filter((step) => step.geometry.length > 1).map((step): WatchLeg => {
    if (step.kind === 'lift') return { kind: 'lift', line: step.geometry, liftId: step.featureId, halfWidthM: 2, pace: 5 };
    const run = step.kind === 'run' ? hill.runs.find((r) => r.id === step.featureId) : undefined;
    if (run) return ridden(run, step.geometry);
    return { kind: step.elevationDeltaM > Math.max(2, 0.04 * step.lengthM) ? 'foot' : 'ride', line: step.geometry, halfWidthM: 1, pace: 6.5 };
  });
}

interface Course extends WatchLeg {
  /** Metres to each point of the line. */
  along: number[];
  total: number;
}

/** One swing to one side: where it starts and how long it is, metres down the line, and how far out it goes. */
interface Swing {
  from: number;
  length: number;
  out: number;
}

export class Autopilot {
  private readonly courses: Course[];
  private leg = 0;
  /** How far down the leg the rider is, metres. */
  private s = 0;
  private swings: Swing[] = [];
  private stood = 0;
  private steer = 0;
  /** A check under way: seconds left of it, and the wait before the next. */
  private check = 0;
  private rest = 0;
  private checks = 0;
  private stopping = false;
  private stoppedFor = 0;
  /** The turn that takes the rider round the trees ahead, looked for again every so often; null with none in the way. */
  private around: number | null = null;
  private look = 0;

  constructor(legs: readonly WatchLeg[], private readonly ground: Pick<RideGround, 'treeAt' | 'slopeAt'>) {
    this.courses = legs.map((leg) => {
      const along = [0];
      for (let i = 1; i < leg.line.length; i++) along.push(along[i - 1] + Math.hypot(leg.line[i].x - leg.line[i - 1].x, leg.line[i].z - leg.line[i - 1].z));
      return { ...leg, along, total: along[along.length - 1] };
    }).filter((leg) => leg.total > 3);
    this.plan();
  }

  get over(): boolean {
    return this.leg >= this.courses.length;
  }

  /** Joins the line where it passes nearest, for a rider already on their way. */
  join(at: Vec2): void {
    let best = { leg: 0, s: 0, away: Infinity };
    this.courses.forEach((course, leg) => {
      if (course.kind !== 'ride') return;
      const near = nearest(course, at, 0, course.total);
      if (near.away < best.away) best = { leg, ...near };
    });
    this.leg = best.leg;
    this.plan();
    this.s = best.s;
  }

  /** The lift has set the rider down: on with the next leg. */
  leftLift(): void {
    if (this.courses[this.leg]?.kind === 'lift') this.advance();
  }

  next(dt: number, r: Watched): Next {
    const course = this.courses[this.leg];
    if (!course) return { kind: 'over' };
    if (course.kind === 'lift') return course.liftId ? { kind: 'lift', id: course.liftId } : this.putAt(course.total, 'foot');
    if (course.kind === 'foot') return this.putAt(course.total, 'foot');

    const near = nearest(course, r.pos, this.s - 15, this.s + 30 + r.speed);
    this.s = Math.max(this.s, near.s);
    const last = this.leg === this.courses.length - 1;
    const left = course.total - this.s;
    if (!last && left < 4 + r.speed * 0.5) {
      this.advance();
      return this.next(dt, r);
    }
    // Begun early enough to stand at the end and not past it.
    if (last && left < 3 + r.speed ** 2 / 9) this.stopping = true;

    // Stood still though the way goes on: pushing first, then put a little further along.
    this.stood = r.speed < 0.7 && r.down === 0 && !this.stopping ? this.stood + dt : 0;
    if (this.stood > STUCK_S) return this.putAt(Math.min(course.total, this.s + 12), 'stuck');

    if (this.stopping) {
      this.stoppedFor += dt;
      if (r.speed < 0.4 || this.stoppedFor > 8) {
        this.leg = this.courses.length;
        return { kind: 'over' };
      }
      return { kind: 'input', input: { ...STEADY, brake: true, steer: r.speed > 4.5 ? 0.6 : 0 } };
    }

    // The line to ride: the run's own, swung from side to side of.
    const ahead = clamp(r.speed * 0.52, 4, 10);
    const aim = this.place(course, this.s + ahead);
    const going = r.speed > 1 ? Math.atan2(r.vx, r.vz) : r.heading;
    let turn = wrap(Math.atan2(aim.x - r.pos.x, aim.z - r.pos.z) - going);

    // Trees in the way: whichever way round them is nearest to the way wanted, and slower.
    let slow = 1;
    this.look -= dt;
    if (this.look <= 0) {
      this.look = 0.05;
      this.around = this.wayRound(r, going, turn);
    }
    if (this.around !== null) {
      turn = this.around;
      slow = 0.65;
    }
    // Heading grows to the left, and steering is positive to the right. Hands are not switches: they take a moment.
    let want = clamp(-turn * (r.speed > 9 ? 2.4 : 1.9), -1, 1);
    // Still sliding towards the side to be turned to: an edge set there now would catch. It waits for the slide to go.
    const sliding = -Math.sin(wrap(going - r.heading)) * r.speed;
    if (want * sliding > 0 && Math.abs(sliding) > CATCHES_MPS) {
      want = Math.sign(want) * Math.min(Math.abs(want), 0.2);
      this.steer = Math.sign(want) * Math.min(this.steer * Math.sign(want), 0.3);
    }
    this.steer += (want - this.steer) * (1 - Math.exp(-8 * dt));

    const most = Math.min(course.pace * (0.9 + 0.2 * chance(this.leg * 7 + 3)), this.bend(course, r.speed), last ? Math.sqrt(2 * EASE_OFF * Math.max(0, left - 3)) + 1.5 : Infinity) * slow;
    this.checkSpeed(dt, r.speed, most, last && left < 60);
    const braking = this.check > 0;
    const input: RideInput = {
      steer: r.grounded ? this.steer : 0,
      brake: braking && r.grounded,
      // Low to pick speed up, and pushing along where it is flat.
      tuck: !braking && r.speed < Math.min(4.2, most * 0.6),
      boost: false,
      grab: false,
    };
    return { kind: 'input', input };
  }

  private wayRound(r: Watched, going: number, wanted: number): number | null {
    const first = this.meets(r, going, wanted);
    if (first === Infinity) return null;
    let best = { turn: wanted, cost: 1.5 + 2 * (SEES_S - first) };
    for (let turn = -1.4; turn <= 1.41; turn += 0.2) {
      const free = this.meets(r, going, turn);
      const cost = (free === Infinity ? 0 : 1.5 + 2 * (SEES_S - free)) + 0.8 * Math.abs(turn - wanted);
      if (cost < best.cost) best = { turn, cost };
    }
    return best.turn;
  }

  /** Seconds until a rider who turns by `turn` meets a tree, or Infinity. */
  private meets(r: Watched, going: number, turn: number): number {
    let [x, z, way] = [r.pos.x, r.pos.z, going];
    const speed = Math.max(3, r.speed);
    const rate = Math.min(1.5, 9 / speed);
    let was = Infinity;
    for (let t = STEP_S; t < SEES_S; t += STEP_S) {
      // An edge takes a moment to be set.
      const most = rate * STEP_S * Math.min(1, t / 0.35);
      way += clamp(going + turn - way, -most, most);
      x += Math.sin(way) * speed * STEP_S;
      z += Math.cos(way) * speed * STEP_S;
      const tree = this.ground.treeAt(x, z, 1.2);
      const away = tree ? Math.hypot(tree.x - x, tree.z - z) : Infinity;
      // Coming away from one is no trouble.
      if (tree && away < was) {
        if (t > STEP_S * 1.5 || Math.hypot(tree.x - r.pos.x, tree.z - r.pos.z) > away) return t;
      }
      was = away;
    }
    return Infinity;
  }

  /** Too fast: a short check, of a length of its own each time, then a while without. */
  private checkSpeed(dt: number, speed: number, most: number, ending: boolean): void {
    this.rest -= dt;
    if (this.check > 0) {
      this.check = speed < most * 0.86 ? 0 : this.check - dt;
      if (this.check <= 0) this.rest = 0.5 + 1.1 * chance(this.checks * 3 + 1);
      return;
    }
    if (speed < most * 1.1) return;
    if (this.rest > 0 && speed < most * 1.35 && !ending) return;
    this.checks += 1;
    this.check = 0.3 + 0.55 * chance(this.checks * 3) + clamp((speed / most - 1.2) * 1.5, 0, 0.9);
  }

  private advance(): void {
    this.leg += 1;
    this.s = 0;
    this.stood = 0;
    this.plan();
  }

  private putAt(s: number, why: 'foot' | 'stuck'): Next {
    const course = this.courses[this.leg];
    const at = this.point(course, s);
    const heading = this.wayAt(course, s);
    this.stood = 0;
    this.s = s;
    if (course.kind === 'foot' || course.kind === 'lift') this.advance();
    return { kind: 'put', x: at.x, z: at.z, heading, why };
  }

  /** Lays the turns down the leg: long and wide, short and quick, now and then none for a while. */
  private plan(): void {
    this.swings = [];
    const course = this.courses[this.leg];
    if (!course || course.kind !== 'ride') return;
    const room = Math.max(0, Math.min(course.halfWidthM - 1.4, 4.6));
    let side = chance(this.leg + 40) < 0.5 ? 1 : -1;
    for (let from = 7, i = this.leg * 100; from < course.total - 18; i++) {
      const roll = chance(i);
      const length = (11 + course.pace * 0.7) * (0.68 + 0.75 * roll);
      // About one in seven is let run straight.
      const out = chance(i + 0.31) < 0.14 ? 0 : side * room * (0.5 + 0.5 * chance(i + 0.57)) * (0.7 + 0.3 * roll);
      const swing = { from, length, out };
      this.swings.push(swing);
      // As wide as the trees leave room for: a little less, hardly at all, or round the other side.
      for (const share of [1, 0.6, 0.3, 0, -0.4]) {
        swing.out = out * share;
        if (this.clear(course, swing)) break;
      }
      from += length;
      if (out) side = -side;
    }
  }

  private clear(course: Course, { from, length }: Swing): boolean {
    for (let s = from + 1; s < from + length; s += 2.5) {
      const { x, z } = this.place(course, s);
      if (this.ground.treeAt(x, z, 1.6)) return false;
    }
    return true;
  }

  /** How far to the left of the line to be at `s`. */
  private swing(s: number): number {
    const w = this.swings.find((swing) => s >= swing.from && s < swing.from + swing.length);
    // It tightens a little after its middle, as a turn does past the fall line.
    if (!w) return 0;
    const u = (s - w.from) / w.length;
    return w.out * Math.sin(Math.PI * (u - 0.05 * Math.sin(2 * Math.PI * u)));
  }

  private point(course: Course, s: number): Vec2 {
    const { line, along } = course;
    let i = 1;
    while (i < along.length - 1 && along[i] < s) i++;
    const t = clamp((s - along[i - 1]) / Math.max(1e-6, along[i] - along[i - 1]), 0, 1);
    return { x: line[i - 1].x + (line[i].x - line[i - 1].x) * t, z: line[i - 1].z + (line[i].z - line[i - 1].z) * t };
  }

  /** Which way the line goes at `s`, over a few metres so a corner in the map is not a corner in the snow. */
  private wayAt(course: Course, s: number): number {
    const a = this.point(course, Math.max(0, s - 4));
    const b = this.point(course, Math.min(course.total, s + 4));
    return Math.atan2(b.x - a.x, b.z - a.z);
  }

  private place(course: Course, s: number): Vec2 {
    const over = s - course.total;
    const following = this.courses[this.leg + 1];
    // Near the end of a leg the eyes are already on the next.
    if (over > 0 && following?.kind === 'ride') return this.point(following, over);
    const at = this.point(course, s);
    const way = this.wayAt(course, s);
    const out = this.swing(s);
    const past = Math.max(0, over);
    return { x: at.x + Math.cos(way) * out + Math.sin(way) * past, z: at.z - Math.sin(way) * out + Math.cos(way) * past };
  }

  /** The most that can be carried into what lies ahead: a bend in the run is taken slower the tighter it is. */
  private bend(course: Course, speed: number): number {
    let most = Infinity;
    for (let far = 4; far < 12 + speed * 1.8; far += 6) {
      const turn = Math.abs(wrap(this.wayAt(course, this.s + far + 6) - this.wayAt(course, this.s + far)));
      const holds = Math.sqrt((BEND_HOLD * 6) / Math.max(turn, 0.02));
      most = Math.min(most, Math.sqrt(holds ** 2 + 2 * 2.5 * far));
    }
    return Math.max(4.5, most);
  }
}

const STEADY: RideInput = { steer: 0, tuck: false, brake: false, boost: false, grab: false };

/** The place on a line nearest to a point, between two distances along it. */
function nearest({ line, along }: Course, at: Vec2, from: number, to: number): { s: number; away: number } {
  let best = { s: Math.max(0, from), away: Infinity };
  for (let i = 1; i < line.length; i++) {
    if (along[i] < from || along[i - 1] > to) continue;
    const [a, b] = [line[i - 1], line[i]];
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const long2 = dx * dx + dz * dz;
    const t = long2 > 1e-9 ? clamp(((at.x - a.x) * dx + (at.z - a.z) * dz) / long2, 0, 1) : 0;
    const s = clamp(along[i - 1] + t * (along[i] - along[i - 1]), Math.max(0, from), to);
    const away = Math.hypot(at.x - a.x - dx * t, at.z - a.z - dz * t);
    if (away < best.away) best = { s, away };
  }
  return best;
}
