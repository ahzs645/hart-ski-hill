/**
 * Times on the hill's runs. The clock starts by itself as the rider leaves a run's top and stops at its bottom; it is
 * given up when they leave the run for good, or are put somewhere else. Runs that share a stretch are all timed at
 * once. Numbers only; where the bests are kept is given.
 */

import type { Gear } from './rider';
import type { Vec2 } from '../hill/types';

export interface TimedRun {
  id: string;
  name: string;
  /** From its top down, in local metres. */
  local: readonly Vec2[];
  halfWidthM: number;
}

/** A best time, and when the rider was each twentieth of the way down, for the gap on the way. */
export interface RunBest {
  seconds: number;
  marks: number[];
  /** The day it was made, `YYYY-MM-DD`. */
  day: string;
}

export interface TimeStore {
  get(runId: string, gear: Gear): RunBest | null;
  put(runId: string, gear: Gear, best: RunBest): void;
}

export interface RunFinish {
  run: TimedRun;
  gear: Gear;
  seconds: number;
  /** Seconds at a quarter, half and three quarters of the way. */
  splits: [number, number, number];
  /** The best before this one. */
  before: RunBest | null;
  /** Whether it is now the best, and is kept. */
  best: boolean;
  topKmh: number;
  averageKmh: number;
}

/** What the clock shows on the way down. */
export interface RunUnderWay {
  run: TimedRun;
  seconds: number;
  /** 0 to 1. */
  share: number;
  /** Seconds behind the best at the same place (ahead when negative); null without one. */
  gap: number | null;
  /** How far down the best was by now, 0 to 1. */
  bestShare: number | null;
}

const MARKS = 20;
/** The shortest run worth a time. */
const SHORTEST_M = 80;
/** The clock starts as the rider passes this far from the top, having been seen above it. */
const GATE_M = 3;
const TOP_M = 10;
const BOTTOM_M = 8;
/** Beyond the run's own edge the clock goes on for a moment; far out, or long out, it stops. */
const EDGE_M = 10;
const FAR_OUT_M = 45;
const LONG_OUT_S = 5;

interface Course {
  run: TimedRun;
  cumulative: number[];
  total: number;
}

interface Attempt {
  course: Course;
  /** Metres along, and the furthest so far. */
  s: number;
  seconds: number;
  started: boolean;
  out: number;
  marks: number[];
  top: number;
}

/** The nearest place on a line between two lengths along it: how far along, and how far off. */
function nearestOn({ run: { local }, cumulative }: Course, p: Vec2, from: number, to: number): { s: number; off: number } {
  let best = { s: from, off: Infinity };
  for (let i = 1; i < local.length; i++) {
    if (cumulative[i] < from || cumulative[i - 1] > to) continue;
    const a = local[i - 1];
    const b = local[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const long = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / long));
    const off = Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
    if (off < best.off) best = { s: cumulative[i - 1] + (cumulative[i] - cumulative[i - 1]) * t, off };
  }
  return best;
}

export class RunClock {
  private readonly courses: Course[];
  private readonly store: TimeStore;
  private attempts: Attempt[] = [];
  private last: Vec2 | null = null;

  constructor(runs: readonly TimedRun[], store: TimeStore) {
    this.store = store;
    this.courses = runs
      .map((run) => {
        const cumulative = [0];
        for (let i = 1; i < run.local.length; i++)
          cumulative.push(cumulative[i - 1] + Math.hypot(run.local[i].x - run.local[i - 1].x, run.local[i].z - run.local[i - 1].z));
        return { run, cumulative, total: cumulative[cumulative.length - 1] };
      })
      .filter((course) => course.total >= SHORTEST_M);
  }

  /** Gives up every run under way: the rider was put somewhere else, took a lift, or changed what they ride on. */
  stop(): void {
    this.attempts = [];
    this.last = null;
  }

  /** Moves the clock on by `dt`; gives the runs finished in it. `fair`: whether a best may be kept. */
  step(dt: number, at: Vec2, speed: number, gear: Gear, fair = true, day = new Date()): RunFinish[] {
    if (this.last && Math.hypot(at.x - this.last.x, at.z - this.last.z) > 25) this.stop();
    this.last = { x: at.x, z: at.z };
    for (const course of this.courses) {
      const top = course.run.local[0];
      if (Math.hypot(at.x - top.x, at.z - top.z) > course.run.halfWidthM + TOP_M) continue;
      const { s, off } = nearestOn(course, at, 0, TOP_M * 2);
      if (s > TOP_M || off > course.run.halfWidthM + 2) continue;
      const known = this.attempts.find((a) => a.course === course);
      if (!known) this.attempts.push({ course, s, seconds: 0, started: s > GATE_M && speed > 2, out: 0, marks: [0], top: 0 });
      // Back at the top before getting far: from the start again.
      else if (known.started && s < GATE_M && known.s < TOP_M) Object.assign(known, { s, seconds: 0, started: false, marks: [0] });
    }
    const finished: RunFinish[] = [];
    this.attempts = this.attempts.filter((a) => {
      const { total, run } = a.course;
      const { s, off } = nearestOn(a.course, at, a.s - 30, a.s + 40);
      if (!a.started) {
        if (off > run.halfWidthM + EDGE_M) return false;
        a.s = s;
        a.started = s > GATE_M && speed > 0.5;
        return true;
      }
      a.seconds += dt;
      a.top = Math.max(a.top, speed);
      a.out = off > run.halfWidthM + EDGE_M ? a.out + dt : 0;
      if (off > run.halfWidthM + FAR_OUT_M || a.out > LONG_OUT_S) return false;
      a.s = Math.max(a.s, s);
      while (a.marks.length <= MARKS && a.s >= (total * a.marks.length) / MARKS) a.marks.push(a.seconds);
      if (a.s < total - BOTTOM_M || a.out > 0) return true;
      finished.push(this.finish(a, gear, fair, day));
      return false;
    });
    return finished;
  }

  private finish({ course: { run, total }, marks, seconds, top }: Attempt, gear: Gear, fair: boolean, day: Date): RunFinish {
    while (marks.length <= MARKS) marks.push(seconds);
    const before = this.store.get(run.id, gear);
    const best = fair && (!before || seconds < before.seconds);
    const rounded = (v: number) => Math.round(v * 100) / 100;
    if (best) {
      const local = new Date(day.getTime() - day.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
      this.store.put(run.id, gear, { seconds: rounded(seconds), marks: marks.map(rounded), day: local });
    }
    return {
      run, gear, seconds, before, best,
      splits: [marks[MARKS / 4], marks[MARKS / 2], marks[(MARKS * 3) / 4]],
      topKmh: top * 3.6,
      averageKmh: (total / seconds) * 3.6,
    };
  }

  /** The run to show a clock for: of those under way, the one furthest down, then the longest. */
  underWay(gear: Gear): RunUnderWay | null {
    const going = this.attempts.filter((a) => a.started && a.out === 0 && a.s > GATE_M);
    if (going.length === 0) return null;
    const a = going.reduce((x, y) => (y.s > x.s + 1 || (Math.abs(y.s - x.s) <= 1 && y.course.total > x.course.total) ? y : x));
    const share = Math.min(1, a.s / a.course.total);
    const best = this.store.get(a.course.run.id, gear);
    let gap: number | null = null;
    let bestShare: number | null = null;
    if (best) {
      const i = Math.min(MARKS - 1, Math.floor(share * MARKS));
      gap = a.seconds - (best.marks[i] + (best.marks[i + 1] - best.marks[i]) * (share * MARKS - i));
      const next = best.marks.findIndex((m) => m > a.seconds);
      bestShare = next < 1 ? 1 : (next - 1 + (a.seconds - best.marks[next - 1]) / Math.max(1e-6, best.marks[next] - best.marks[next - 1])) / MARKS;
    }
    return { run: a.course.run, seconds: a.seconds, share, gap, bestShare };
  }
}

/** A place a share of the way down a run. */
export function placeDown(line: readonly Vec2[], share: number): Vec2 {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
  let left = total * Math.min(1, Math.max(0, share));
  for (let i = 1; i < line.length; i++) {
    const long = Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
    if (left <= long && long > 0) {
      const t = left / long;
      return { x: line[i - 1].x + (line[i].x - line[i - 1].x) * t, z: line[i - 1].z + (line[i].z - line[i - 1].z) * t };
    }
    left -= long;
  }
  return line[line.length - 1];
}

const isBest = (v: unknown): v is RunBest => {
  const b = v as RunBest | null;
  return !!b && Number.isFinite(b.seconds) && b.seconds > 0 && Array.isArray(b.marks) && b.marks.length === MARKS + 1 &&
    b.marks.every((m, i) => Number.isFinite(m) && (i === 0 || m >= b.marks[i - 1]));
};

/** Bests kept in the browser for one hill; in memory only where it keeps nothing (private browsing). */
export function browserTimes(hillId: string, storage: () => Storage = () => localStorage): TimeStore {
  const key = `hart-ski-times:${hillId}`;
  let all: Record<string, Partial<Record<Gear, RunBest>>> = {};
  try {
    const read: unknown = JSON.parse(storage().getItem(key) ?? '{}');
    if (read && typeof read === 'object') all = read as typeof all;
  } catch {
    // Nothing kept, or not readable: start afresh.
  }
  return {
    get: (runId, gear) => {
      const best = all[runId]?.[gear];
      return isBest(best) ? best : null;
    },
    put: (runId, gear, best) => {
      all[runId] = { ...all[runId], [gear]: best };
      try {
        storage().setItem(key, JSON.stringify(all));
      } catch {
        // The time lasts for this visit only.
      }
    },
  };
}
