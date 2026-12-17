/**
 * A lift worked out from its line on the map: where its towers stand and how tall they are, how its
 * ropes hang between them, the loop its chairs, cabins or bars go round, and where each of them is at
 * a moment of the hill's clock. Both pictures and the ride itself read it, so they cannot differ, and
 * a replay finds every chair where it was. No three.js and no browser here.
 *
 * Plan: `s` runs from 0 at the mapped bottom of the line to its length at the top, and past both ends.
 * Going up is on the right-hand side of the line, facing uphill.
 */

import type { Vec2 } from '../../../hill/types';

export type LiftKind = 'chair' | 'gondola' | 'drag' | 'carpet';

/** What is known of a lift; whatever is missing is taken from the usual lift of its kind (`USUAL`). */
export interface LiftInput {
  id: string;
  name: string;
  aerialway: string;
  /** From the bottom to the top. */
  line: readonly Vec2[];
  seats?: number;
  perHour?: number;
  rideMinutes?: number;
  stations?: { bottom?: readonly Vec2[]; top?: readonly Vec2[] };
}

/** What a line is planned over. */
export interface LiftSite {
  groundAt(x: number, z: number): number;
  /** True where a tower would stand on a run. */
  onRun?(x: number, z: number): boolean;
  /** True where a tower stands close enough to a run to be padded. */
  byRun?(x: number, z: number): boolean;
}

interface Shape {
  /** Half the distance between the two ropes, which is also the wheels' radius, metres. */
  half: number;
  /** From the rope down to a standing rider's feet: the rope's height in a station. */
  hang: number;
  /** The least air kept between the rope and the snow. */
  clear: number;
  /** The rope's height at a tower on easy ground. */
  tall: number;
  /** Metres between towers: the least, the usual and the most. */
  span: readonly [number, number, number];
  /** Metres of rope under cover at a station with no outline. */
  cover: number;
}

/** A chair's seat hangs 3.9 m under the rope and half a metre over the feet; a cabin's floor 4.3 m under it. */
const SHAPES: Record<Exclude<LiftKind, 'carpet'>, Shape> = {
  chair: { half: 2.6, hang: 4.4, clear: 8, tall: 10, span: [35, 68, 90], cover: 14 },
  gondola: { half: 3.1, hang: 4.5, clear: 11.5, tall: 14.5, span: [45, 92, 120], cover: 22 },
  drag: { half: 1.5, hang: 3.4, clear: 4.9, tall: 6.1, span: [18, 36, 48], cover: 1.5 },
};

/** The usual lift of each kind. Chairs longer than `LONG_CHAIR_M` let go of the rope in the stations and run fast. */
const USUAL = {
  fastChair: { seats: 4, speed: 5, perHour: 2400 },
  fixedChair: { seats: 4, speed: 2.3, perHour: 1800 },
  gondola: { seats: 8, speed: 5.5, perHour: 2400 },
  drag: { seats: 2, speed: 2.5, perHour: 1000 },
  carpet: { seats: 1, speed: 0.7, perHour: 1000 },
} as const;
const LONG_CHAIR_M = 700;
/** A rope faster than this is let go of in the stations: nobody can sit down on a chair that fast. */
const FIXED_GRIP_MPS = 3.2;
/** How slowly a chair or cabin that has let go of the rope passes through a station, m/s. */
const STATION_MPS = { chair: 1, gondola: 0.45 } as const;
/** A rope hangs this many metres lower in the middle of a span, for each square metre of its length. */
const SAG = 1.6e-4;
/** A carpet longer than this has a cover. */
const COVERED_CARPET_M = 120;

export interface Tower {
  /** Metres along the line. */
  s: number;
  x: number;
  z: number;
  /** The snow at its foot, and the rope over it. */
  ground: number;
  rope: number;
  /** The rope's slope over it, rise over run uphill. */
  slope: number;
  /** The rope is held down here rather than carried: it climbs away harder than it comes. */
  holdsDown: boolean;
  padded: boolean;
}

export interface Terminal {
  /** Metres along the line of the wheel's axle, and of where the rope leaves the station. */
  wheel: number;
  mouth: number;
  /** Height of the rope, and of the platform a rider stands on. */
  rope: number;
  floor: number;
  /** Where a rider gets on (bottom) or off (top), metres along the line. */
  step: number;
  outline?: readonly Vec2[];
}

/** A chair, cabin or bar at a moment: where its grip holds the rope, and the way it goes. */
export interface Carrier {
  x: number;
  y: number;
  z: number;
  /** As the rider's: 0 is +z, a quarter turn +x. */
  heading: number;
  /** m/s. */
  speed: number;
  /** Rocking fore and aft, radians. */
  swing: number;
  /** Going up, from the bottom wheel to the top one. */
  up: boolean;
  /** Metres gone round the loop since the bottom wheel. */
  gone: number;
}

interface RopePoint {
  s: number;
  y: number;
  /** Metres of rope from the first point, and how far it hangs in the span that follows. */
  along: number;
  sag: number;
}

/** A stretch of the loop driven at one speed, or speeding up or slowing evenly. */
interface Stretch {
  from: number;
  length: number;
  v0: number;
  v1: number;
  at: number;
  seconds: number;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function liftKind(aerialway: string): LiftKind {
  if (aerialway === 'gondola' || aerialway === 'cable_car' || aerialway === 'mixed_lift') return 'gondola';
  if (aerialway === 'chair_lift') return 'chair';
  return aerialway === 'magic_carpet' ? 'carpet' : 'drag';
}

export class LiftLine {
  readonly id: string;
  readonly name: string;
  readonly kind: LiftKind;
  readonly seats: number;
  /** Plan length, metres. */
  readonly lengthM: number;
  /** The rope's speed, or the belt's, m/s. */
  readonly speed: number;
  /** Chairs and cabins that let go of the rope in the stations. */
  readonly detachable: boolean;
  readonly covered: boolean;
  /** Half the distance between the ropes. */
  readonly half: number;
  readonly bottom: Terminal;
  readonly top: Terminal;
  readonly towers: readonly Tower[];
  /** How many chairs, cabins or bars there are, the seconds between two, and the seconds one takes round the loop. */
  readonly carriers: number;
  readonly interval: number;
  readonly loopSeconds: number;
  /** Metres round the loop where a rider gets on and off. */
  readonly getOn: number;
  readonly getOff: number;
  private readonly line: readonly Vec2[];
  private readonly lengths: number[];
  private readonly points: RopePoint[];
  private readonly stretches: Stretch[];
  private readonly climb: number;

  constructor(input: LiftInput, private readonly site: LiftSite) {
    this.id = input.id;
    this.name = input.name;
    this.kind = liftKind(input.aerialway);
    this.line = input.line.filter((p, i) => i === 0 || Math.hypot(p.x - input.line[i - 1].x, p.z - input.line[i - 1].z) > 1e-6);
    this.lengths = [0];
    for (let i = 1; i < this.line.length; i++)
      this.lengths.push(this.lengths[i - 1] + Math.hypot(this.line[i].x - this.line[i - 1].x, this.line[i].z - this.line[i - 1].z));
    this.lengthM = this.lengths[this.lengths.length - 1];
    const rise = this.groundAt(this.lengthM) - this.groundAt(0);
    const timed = input.rideMinutes ? Math.hypot(this.lengthM, rise) / (input.rideMinutes * 60) : 0;
    const fast = timed ? timed > FIXED_GRIP_MPS : this.lengthM > LONG_CHAIR_M;
    const usual = USUAL[this.kind !== 'chair' ? this.kind : fast ? 'fastChair' : 'fixedChair'];
    this.speed = timed || usual.speed;
    this.seats = input.seats ?? usual.seats;
    this.detachable = this.kind === 'gondola' || (this.kind === 'chair' && this.speed > FIXED_GRIP_MPS);
    this.covered = this.kind === 'carpet' && this.lengthM > COVERED_CARPET_M;

    if (this.kind === 'carpet') {
      const end = (s: number): Terminal => ({ wheel: s, mouth: s, rope: this.groundAt(s), floor: this.groundAt(s), step: s });
      this.half = 0;
      this.bottom = end(0);
      this.top = end(this.lengthM);
      this.towers = [];
      this.points = [];
      this.stretches = [];
      this.carriers = this.interval = this.loopSeconds = this.climb = 0;
      this.getOn = 0;
      this.getOff = this.lengthM;
      return;
    }

    const shape = SHAPES[this.kind];
    this.half = shape.half;
    this.bottom = this.terminal(0, 1, shape, input.stations?.bottom);
    this.top = this.terminal(this.lengthM, -1, shape, input.stations?.top);
    this.towers = this.stand(shape);
    this.points = this.hangRope();
    this.climb = this.points[this.points.length - 1].along;
    this.stretches = this.drive();
    const last = this.stretches[this.stretches.length - 1];
    const seconds = last.at + last.seconds;
    // A whole number of carriers, the same number of seconds apart, as near as that comes to the people an hour.
    this.carriers = Math.max(2, Math.round((seconds * (input.perHour ?? (usual.perHour * this.seats) / usual.seats)) / 3600 / this.seats));
    this.loopSeconds = seconds;
    this.interval = seconds / this.carriers;
    this.getOn = this.goneAt(this.bottom.step);
    this.getOff = this.goneAt(this.top.step);
  }

  /** A place on the line `s` metres from the bottom, `right` metres to the right facing uphill, and the unit way uphill. */
  at(s: number, right = 0): { x: number; z: number; tx: number; tz: number } {
    const { line, lengths } = this;
    let i = 1;
    while (i < line.length - 1 && lengths[i] < s) i++;
    const a = line[i - 1];
    const len = lengths[i] - lengths[i - 1];
    const tx = (line[i].x - a.x) / len;
    const tz = (line[i].z - a.z) / len;
    const d = s - lengths[i - 1];
    return { x: a.x + tx * d - tz * right, z: a.z + tz * d + tx * right, tx, tz };
  }

  /** The snow `s` metres along the line. */
  groundAt(s: number, right = 0): number {
    const p = this.at(s, right);
    return this.site.groundAt(p.x, p.z);
  }

  /** The rope's height `s` metres along the line, and its slope there. */
  ropeAt(s: number): { y: number; slope: number } {
    const { points } = this;
    let lo = 0;
    let hi = points.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (points[mid].s <= s) lo = mid;
      else hi = mid - 1;
    }
    const a = points[lo];
    const b = points[lo + 1];
    const span = b.s - a.s;
    const t = clamp((s - a.s) / span, 0, 1);
    return { y: a.y + (b.y - a.y) * t - 4 * a.sag * t * (1 - t), slope: (b.y - a.y - 4 * a.sag * (1 - 2 * t)) / span };
  }

  /** The rope all the way round, as points at every tower and wheel and at least every `step` metres between. */
  ropeRound(step: number): { x: number; y: number; z: number }[] {
    const { points, climb } = this;
    const turn = Math.PI * this.half;
    const up: number[] = [];
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1].along, points[i].along];
      const parts = points[i - 1].sag === 0 ? 1 : Math.max(3, Math.ceil((b - a) / step));
      for (let k = 0; k < parts; k++) up.push(a + ((b - a) * k) / parts);
    }
    const bend = Array.from({ length: 9 }, (_, k) => (turn * k) / 9);
    const round = [...up, ...bend.map((d) => climb + d), ...[climb, ...up.slice(1).reverse()].map((d) => climb * 2 + turn - d), ...bend.map((d) => climb * 2 + turn + d), 0];
    return round.map((gone) => {
      const { x, y, z } = this.place(gone, 0, 0, 0, {} as Carrier);
      return { x, y, z };
    });
  }

  /** Metres round the loop, going up, of a place on the line. */
  goneAt(s: number): number {
    const { points } = this;
    let i = 0;
    while (i < points.length - 2 && points[i + 1].s <= s) i++;
    const a = points[i];
    const b = points[i + 1];
    return a.along + (b.along - a.along) * clamp((s - a.s) / (b.s - a.s), 0, 1);
  }

  /** Seconds round the loop, from the bottom wheel, at which a carrier has gone `gone` metres. */
  secondsAt(gone: number): number {
    const p = this.stretches.find((q) => gone <= q.from + q.length) ?? this.stretches[this.stretches.length - 1];
    const d = clamp(gone - p.from, 0, p.length);
    const gain = (p.v1 * p.v1 - p.v0 * p.v0) / (2 * p.length);
    if (Math.abs(gain) < 1e-9) return p.at + d / p.v0;
    return p.at + (Math.sqrt(p.v0 * p.v0 + 2 * gain * d) - p.v0) / gain;
  }

  /** Where a carrier is when the hill's clock reads `clock` seconds. */
  carrier(i: number, clock: number, out: Carrier = {} as Carrier): Carrier {
    const t = mod(clock + i * this.interval, this.loopSeconds);
    let p = this.stretches[0];
    for (const q of this.stretches) if (q.at <= t) p = q;
    const u = t - p.at;
    const gain = (p.v1 - p.v0) / p.seconds;
    const speed = p.v0 + gain * u;
    return this.place(p.from + p.v0 * u + (gain * u * u) / 2, speed, i, clock, out);
  }

  /** The carrier a rider who is ready at `clock` takes, and when it reaches them. */
  next(clock: number): { carrier: number; arrives: number } {
    const there = this.secondsAt(this.getOn);
    const wait = mod(there - clock, this.interval);
    return { carrier: mod(Math.round((there - clock - wait) / this.interval), this.carriers), arrives: clock + wait };
  }

  private place(gone: number, speed: number, i: number, clock: number, out: Carrier): Carrier {
    const turn = Math.PI * this.half;
    const { climb } = this;
    out.gone = gone;
    out.speed = speed;
    out.up = gone <= climb;
    // Wind and the rope's own shiver: each rocks in its own time, a little.
    out.swing = 0.018 * Math.sin(clock * 1.3 + i * 2.4) + 0.012 * Math.sin(clock * 0.47 + i * 1.1);
    const along = out.up ? gone : climb * 2 + turn - gone;
    if (gone <= climb || (gone > climb + turn && gone <= climb * 2 + turn)) {
      const { points } = this;
      let lo = 0;
      let hi = points.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (points[mid].along <= along) lo = mid;
        else hi = mid - 1;
      }
      const a = points[lo];
      const b = points[lo + 1];
      const t = (along - a.along) / (b.along - a.along);
      const p = this.at(a.s + (b.s - a.s) * t, out.up ? this.half : -this.half);
      out.x = p.x;
      out.y = a.y + (b.y - a.y) * t - 4 * a.sag * t * (1 - t);
      out.z = p.z;
      out.heading = out.up ? Math.atan2(p.tx, p.tz) : Math.atan2(-p.tx, -p.tz);
      return out;
    }
    // Round a wheel: from the side going up, over the far side, to the side coming down, and at the bottom back again.
    const atTop = gone <= climb + turn;
    const end = atTop ? this.top : this.bottom;
    const angle = ((atTop ? gone - climb : gone - climb * 2 - turn) / turn) * Math.PI;
    const way = atTop ? 1 : -1;
    const p = this.at(end.wheel + Math.sin(angle) * this.half * way, Math.cos(angle) * this.half * way);
    out.x = p.x;
    out.y = end.rope;
    out.z = p.z;
    // Anticlockwise seen from above.
    out.heading = Math.atan2(p.tx * way, p.tz * way) + angle;
    return out;
  }

  /** A station: its wheel, where the rope leaves it, and a level platform over the highest snow a rider crosses. */
  private terminal(end: number, inward: 1 | -1, shape: Shape, outline?: readonly Vec2[]): Terminal {
    let wheel = 0;
    let mouth = this.detachable || this.kind === 'drag' ? shape.cover : 4;
    if (outline && outline.length > 2) {
      const p = this.at(end);
      const reach = outline.map((q) => ((q.x - p.x) * p.tx + (q.z - p.z) * p.tz) * inward);
      const first = Math.min(...reach);
      const last = Math.max(...reach);
      // Where one lift hands over to the next the hall runs on past the line's end: its wheel stands just inside.
      wheel = first < -12 && last > 12 ? shape.half * 2 : first + shape.half + 1.3;
      mouth = clamp(last, wheel + 4, wheel + 26);
    }
    const on = wheel + (this.kind === 'drag' ? 5 : 3);
    let floor = this.groundAt(end + mouth * inward, shape.half);
    // As far as the mouth: the rope runs level until there, and a rider's feet hang at the platform's height.
    for (let d = wheel - shape.half - 2; d <= Math.max(on + 5, mouth); d += 1) floor = Math.max(floor, this.groundAt(end + d * inward), this.groundAt(end + d * inward, shape.half));
    if (this.kind === 'drag') floor = this.groundAt(end + on * inward, shape.half);
    let rope = floor + shape.hang;
    for (let d = wheel; d <= mouth; d += 2) rope = Math.max(rope, this.groundAt(end + d * inward) + (this.kind === 'drag' ? 2.8 : 3));
    return { wheel: end + wheel * inward, mouth: end + mouth * inward, rope, floor, step: end + on * inward, outline };
  }

  /**
   * Chooses the towers' places: of every way to step from station to station between the least and the most span, the
   * one that costs least. A span costs by how far it is from the usual, by how much the rope would have to be lifted to
   * clear the snow under it (so towers draw together over a brow), and a tower costs much more on a run than beside it.
   * Then each is made tall enough for the rope to clear the snow.
   */
  private stand(shape: Shape): Tower[] {
    const { bottom, top, site } = this;
    const [least, usual, most] = shape.span;
    const free = top.mouth - bottom.mouth;
    const step = this.kind === 'drag' ? 3 : 5;
    const n = Math.max(2, Math.round(free / step));
    const gap = free / n;
    const places = Array.from({ length: n + 1 }, (_, i) => bottom.mouth + i * gap);
    const ground = places.map((s) => this.groundAt(s));
    const onRun = places.map((s) => {
      const p = this.at(s);
      return site.onRun?.(p.x, p.z) ?? false;
    });
    const rope = (i: number) => (i === 0 ? bottom.rope : i === n ? top.rope : ground[i] + shape.tall);
    // The rope climbs from a station to its first tower, so the snow is nearer it there than between two towers.
    const clearAt = (s: number) => Math.min(shape.clear, shape.hang + Math.min(s - bottom.mouth, top.mouth - s) * 0.12);
    const cost = new Float64Array(n + 1).fill(Infinity);
    const from = new Int32Array(n + 1);
    cost[0] = 0;
    for (let b = 1; b <= n; b++) {
      for (let a = b - 1; a >= 0; a--) {
        const span = (b - a) * gap;
        if (span > most) break;
        const atEnd = a === 0 || b === n;
        if (span < (atEnd ? Math.min(least * 0.3, free * 0.4) : least)) continue;
        const wish = atEnd ? usual * 0.3 : usual;
        let short = 0;
        for (let k = a + 1; k < b; k++) {
          const t = (k - a) / (b - a);
          const y = rope(a) + (rope(b) - rope(a)) * t - 4 * SAG * span * span * t * (1 - t);
          short = Math.max(short, clearAt(places[k]) - (y - ground[k]));
        }
        const c = cost[a] + ((span - wish) / usual) ** 2 + 0.05 + 0.35 * short * short + (onRun[b] && b < n ? 2.5 : 0);
        if (c < cost[b]) {
          cost[b] = c;
          from[b] = a;
        }
      }
    }
    const chosen: number[] = [];
    if (Number.isFinite(cost[n])) for (let i = from[n]; i > 0; i = from[i]) chosen.unshift(i);

    const at = [0, ...chosen, n];
    const height = at.map(rope);
    for (let round = 0; round < 40; round++) {
      let worst = 0;
      for (let j = 1; j < at.length; j++) {
        const [a, b] = [at[j - 1], at[j]];
        const span = (b - a) * gap;
        for (let k = a + 1; k < b; k++) {
          const t = (k - a) / (b - a);
          const short = clearAt(places[k]) - (height[j - 1] + (height[j] - height[j - 1]) * t - 4 * SAG * span * span * t * (1 - t) - ground[k]);
          if (short <= 0.01) continue;
          worst = Math.max(worst, short);
          // Lift whichever ends can be lifted, the nearer one more.
          const [wa, wb] = [j - 1 > 0 ? 1 - t : 0, j < at.length - 1 ? t : 0];
          const share = wa * (1 - t) + wb * t;
          if (share === 0) continue;
          height[j - 1] += (short * wa) / share;
          height[j] += (short * wb) / share;
        }
      }
      if (worst === 0) break;
    }
    return chosen.map((i, k) => {
      const j = k + 1;
      const before = (height[j] - height[j - 1]) / ((at[j] - at[j - 1]) * gap);
      const after = (height[j + 1] - height[j]) / ((at[j + 1] - at[j]) * gap);
      const p = this.at(places[i]);
      return {
        s: places[i], x: p.x, z: p.z, ground: ground[i], rope: height[j],
        slope: (before + after) / 2, holdsDown: after - before > 0.02,
        padded: site.byRun?.(p.x, p.z) ?? false,
      };
    });
  }

  private hangRope(): RopePoint[] {
    const { bottom, top, towers } = this;
    const at: [number, number][] = [
      [bottom.wheel, bottom.rope], [bottom.mouth, bottom.rope],
      ...towers.map((t): [number, number] => [t.s, t.rope]),
      [top.mouth, top.rope], [top.wheel, top.rope],
    ];
    let along = 0;
    return at.map(([s, y], i) => {
      if (i > 0) along += Math.hypot(s - at[i - 1][0], y - at[i - 1][1]);
      const next = at[i + 1];
      const covered = i === 0 || i >= at.length - 2;
      return { s, y, along, sag: covered || !next ? 0 : SAG * (next[0] - s) ** 2 };
    });
  }

  /** The loop as stretches of even speed or even change of speed, with the time each is reached. */
  private drive(): Stretch[] {
    const v = this.speed;
    const { climb, half } = this;
    const turn = Math.PI * half;
    const out: Stretch[] = [];
    let from = 0;
    let at = 0;
    const go = (length: number, v0: number, v1: number) => {
      const seconds = (2 * length) / (v0 + v1);
      out.push({ from, length, v0, v1, at, seconds });
      from += length;
      at += seconds;
    };
    if (!this.detachable) {
      go(climb * 2 + turn * 2, v, v);
      return out;
    }
    const slow = STATION_MPS[this.kind === 'gondola' ? 'gondola' : 'chair'];
    const [below, above] = [this.bottom, this.top].map((t) => Math.abs(t.mouth - t.wheel));
    // The first part of a station is taken slowly, where riders get on and off; the rest brings a chair up to the rope's speed.
    const [belowSlow, aboveSlow] = [below * 0.4, above * 0.4];
    const line = climb - below - above;
    go(belowSlow, slow, slow);
    go(below - belowSlow, slow, v);
    go(line, v, v);
    go(above - aboveSlow, v, slow);
    go(aboveSlow + turn + aboveSlow, slow, slow);
    go(above - aboveSlow, slow, v);
    go(line, v, v);
    go(below - belowSlow, v, slow);
    go(belowSlow + turn, slow, slow);
    return out;
  }
}
