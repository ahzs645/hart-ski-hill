/**
 * The other people on the hill: skiers and boarders coming down the runs, going up the lifts, and standing at the foot of
 * them. They are made up, for company: nobody was counted, and none is a sign that a run or a lift is open. Where each is
 * hangs on the ride's clock alone, as the lifts' chairs do, so both pictures and a replay show the same people in the
 * same places; only stepping out of the rider's way depends on the rider. Numbers only.
 */

import type { Hill } from '../../hill/loadHill';
import { groomingOf } from '../../hill/grooming';
import { placeRoll } from '../../hill/forestZones';
import { CHAIR_FEET_M } from '../liftRide';
import type { Point3, RideDress, RideViewpoint, RideWorld } from '../rideRenderer';
import type { Carrier, LiftLine } from './lifts/liftLine';
import { roundCorners } from './runField';
import { shapedHeight } from './snowShapes';
import { stations } from './village';

/** How a figure holds itself: so many steps of lean from left to right, then standing, towed and sitting. */
export const LEANS = 7;
export const STAND = LEANS;
export const TOWED = LEANS + 1;
export const SITTING = LEANS + 2;
export const STANCES = LEANS + 3;

export interface OtherPerson extends Point3 {
  heading: number;
  /** The snow's unit normal under them; straight up for one sitting. */
  normal: Point3;
  /** Below `STANCES`. */
  stance: number;
  /** Any whole number: which clothes and gear they have. */
  look: number;
  /** Metres from the eye. */
  away: number;
}

/** Somebody on a tow bar: that bar is drawn stretched to them. */
export interface TowedPerson {
  lift: number;
  carrier: number;
  rider: Point3;
}

export interface OthersShown {
  people: OtherPerson[];
  towed: TowedPerson[];
}

/** Metres of run to each person on it, and the share of a lift's places that are taken. */
const BUSY: Record<Exclude<RideDress['others'], 'none'>, { runM: number; taken: number; waiting: number }> = {
  some: { runM: 130, taken: 0.35, waiting: 2 },
  many: { runM: 50, taken: 0.75, waiting: 5 },
};
/** People farther than this are not worked out: a few pixels by then. */
const SEEN_M = 900;
const STEP_M = 3;
/** Seconds spent getting going, stopping, and standing at either end of a run. */
const START_S = 3;
const STOP_S = 3;
const REST_S = 5;
const SPEED: Record<string, number> = { easy: 5.5, intermediate: 8, advanced: 10, expert: 9 };
/** How near a person comes to the rider before they are found a step aside. */
const ASIDE_M = 2.4;
const TOW_BACK_M = 2.6;
/** Metres between two on a belt. */
const BELT_M = 7;

interface Track {
  at: { x: number; z: number; tx: number; tz: number }[];
  lengthM: number;
  /** Half the snow they use, metres. */
  halfM: number;
  speed: number;
  middle: { x: number; z: number; reach: number };
}

interface Skier {
  track: Track;
  look: number;
  speed: number;
  /** Seconds round: down, a rest, and down again. */
  round: number;
  late: number;
}

const roll = (a: number, b: number) => placeRoll(a * 7.31 + 0.17, b * 3.77 + 0.41);
const smooth = (from: number, to: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const UP: Point3 = { x: 0, y: 1, z: 0 };

export class Others {
  private readonly skiers: Skier[] = [];
  private readonly waiting: { x: number; z: number; heading: number; look: number }[] = [];
  private readonly taken: number;
  private readonly at = {} as Carrier;

  constructor(
    private readonly hill: Pick<Hill, 'runs' | 'terrain'>,
    private readonly world: Pick<RideWorld, 'lifts' | 'shapes' | 'trees'>,
    how: RideDress['others'],
  ) {
    const busy = how === 'none' ? null : BUSY[how];
    this.taken = busy?.taken ?? 0;
    if (!busy) return;
    hill.runs.forEach((run, r) => {
      if (run.gladed || run.local.length < 2 || !(run.lengthM > 60)) return;
      const line = roundCorners(run.startElevation >= run.endElevation ? run.local : [...run.local].reverse());
      const at = stations(line, STEP_M).filter(({ x, z }) => hill.terrain.contains(x, z, 6));
      if (at.length < 12) return;
      const middle = at[at.length >> 1];
      const reach = Math.max(...at.map(({ x, z }) => Math.hypot(x - middle.x, z - middle.z)));
      const track: Track = {
        at,
        lengthM: (at.length - 1) * STEP_M,
        halfM: Math.max(1.5, groomingOf(run).halfWidthM - 1.2),
        speed: SPEED[run.difficulty] ?? SPEED.intermediate,
        middle: { x: middle.x, z: middle.z, reach },
      };
      const n = Math.max(1, Math.round(track.lengthM / busy.runM));
      for (let i = 0; i < n; i++) {
        const speed = track.speed * (0.8 + 0.45 * roll(r, i));
        const round = track.lengthM / speed + (START_S + STOP_S) / 2 + REST_S * 2;
        // Spread down the run, and not evenly.
        this.skiers.push({ track, look: Math.floor(roll(i + 11, r) * 997), speed, round, late: ((i + 0.7 * roll(r + 5, i)) / n) * round });
      }
    });
    world.lifts.forEach((lift, index) => {
      for (let i = 0; i < busy.waiting; i++) {
        // Behind where the rider stands to get on, to one side, in twos.
        const p = lift.at(lift.bottom.step - 4.5 - 1.9 * (i >> 1) - roll(index, i), lift.half + 0.8 + (i % 2) * 1.3);
        if (!hill.terrain.contains(p.x, p.z, 2) || world.trees.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < 1.6)) continue;
        this.waiting.push({ x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz) + (roll(i, index) - 0.5) * 1.6, look: Math.floor(roll(index + 3, i) * 997) });
      }
    });
  }

  /** Who carries on a lift's chair, bar or cabin at a moment: nobody, or a whole number of their own for this trip. */
  private riderOn(line: LiftLine, index: number, carrier: number, clock: number): number {
    const trip = Math.floor((clock + carrier * line.interval) / line.loopSeconds);
    const pick = roll(index * 31 + carrier, trip);
    return pick < this.taken ? 1 + Math.floor((pick / this.taken) * 997) : 0;
  }

  /** The nearest `most` people to the eye, nearest first, and those of them on tow bars. */
  shown({ eye, target, rider, clock = 0, seat }: RideViewpoint, most: number): OthersShown {
    const people: (OtherPerson & { towed?: TowedPerson })[] = [];
    if (!this.taken) return { people, towed: [] };
    const [ax, ay, az] = [target.x - eye.x, target.y - eye.y, target.z - eye.z];
    const add = (x: number, y: number, z: number, heading: number, stance: number, look: number, normal: Point3 | null, towed?: TowedPerson) => {
      const [dx, dy, dz] = [x - eye.x, y - eye.y, z - eye.z];
      const away = Math.hypot(dx, dy, dz);
      // Behind the eye only while near enough to throw a shadow into view.
      if (away > SEEN_M || (away > 25 && dx * ax + dy * ay + dz * az < 0)) return;
      people.push({ x, y, z, heading, stance, look, away, normal: normal ?? UP, towed });
    };
    const onSnow = (x: number, z: number, heading: number, stance: number, look: number) => {
      // Never through the rider: a step to the side they are on already.
      const [sx, sz] = [x - rider.x, z - rider.z];
      const near = Math.hypot(sx, sz);
      if (near < ASIDE_M) {
        const [ux, uz] = near > 0.05 ? [sx / near, sz / near] : [Math.cos(heading), -Math.sin(heading)];
        x = rider.x + ux * (ASIDE_M + near) * 0.5;
        z = rider.z + uz * (ASIDE_M + near) * 0.5;
      }
      add(x, this.snow(x, z), z, heading, stance, look, this.normalAt(x, z));
    };

    for (const { track, look, speed, round, late } of this.skiers) {
      const { middle, at, lengthM, halfM } = track;
      if (Math.hypot(middle.x - eye.x, middle.z - eye.z) > SEEN_M + middle.reach) continue;
      const turn = Math.floor((clock + late) / round);
      const t = clock + late - turn * round - REST_S;
      const down = lengthM / speed + (START_S + STOP_S) / 2;
      const s = gone(t, down, speed, lengthM);
      const i = Math.min(at.length - 2, Math.floor(s / STEP_M));
      const u = Math.min(1, s / STEP_M - i);
      const [a, b] = [at[i], at[i + 1]];
      const [tx, tz] = [a.tx + (b.tx - a.tx) * u, a.tz + (b.tz - a.tz) * u];
      // Turns from side to side about a line of their own, another each time down, and none where they start and stop.
      const wave = (2 * Math.PI) / (speed * (2.9 + 1.4 * roll(look, turn)));
      const swing = Math.min(halfM * 0.7, 0.42 * speed) * (0.55 + 0.45 * roll(turn, look)) * smooth(0, 25, s) * smooth(lengthM, lengthM - 20, s);
      const off = (halfM - swing) * (roll(look + 1, turn) * 2 - 1);
      const phase = s * wave + look;
      const left = off + swing * Math.sin(phase);
      const heading = Math.atan2(tx, tz) + Math.atan(swing * wave * Math.cos(phase));
      const moving = t > 0.3 && t < down - 0.8;
      const lean = Math.min(1, Math.max(-1, (swing * wave * wave * Math.sin(phase) * speed * speed) / 6));
      const long = Math.hypot(tx, tz) || 1;
      onSnow(
        a.x + (b.x - a.x) * u + (tz / long) * left,
        a.z + (b.z - a.z) * u - (tx / long) * left,
        heading,
        moving ? Math.round(((lean + 1) / 2) * (LEANS - 1)) : STAND,
        look,
      );
    }
    for (const { x, z, heading, look } of this.waiting) onSnow(x, z, heading, STAND, look);
    this.world.lifts.forEach((line, index) => this.onLift(line, index, clock, seat, add));

    people.sort((a, b) => a.away - b.away);
    if (people.length > most) people.length = most;
    return { people, towed: people.flatMap(({ towed }) => (towed ? [towed] : [])) };
  }

  private onLift(
    line: LiftLine,
    index: number,
    clock: number,
    seat: RideViewpoint['seat'],
    add: (x: number, y: number, z: number, heading: number, stance: number, look: number, normal: Point3 | null, towed?: TowedPerson) => void,
  ): void {
    if (line.kind === 'carpet') {
      const places = Math.floor(line.lengthM / BELT_M);
      const gone = clock * line.speed;
      const first = Math.floor(gone / BELT_M);
      for (let i = 0; i < places; i++) {
        const pick = roll(index * 13 + 5, first - i);
        if (pick >= this.taken) continue;
        const p = line.at(i * BELT_M + (gone % BELT_M));
        add(p.x, this.snow(p.x, p.z) + 0.11, p.z, Math.atan2(p.tx, p.tz), STAND, Math.floor(pick * 9973), this.normalAt(p.x, p.z));
      }
      return;
    }
    // Nobody is seen through a cabin's windows.
    if (line.kind === 'gondola') return;
    for (let i = 0; i < line.carriers; i++) {
      if (seat?.lift === index && seat.carrier === i) continue;
      const look = this.riderOn(line, index, i, clock);
      if (!look) continue;
      const c = line.carrier(i, clock, this.at);
      if (!c.up || c.gone < line.getOn + (line.kind === 'drag' ? TOW_BACK_M : 0) || c.gone > line.getOff) continue;
      const [s, k] = [Math.sin(c.heading), Math.cos(c.heading)];
      if (line.kind === 'drag') {
        const [x, z] = [c.x - s * TOW_BACK_M, c.z - k * TOW_BACK_M];
        const rider = { x, y: this.snow(x, z), z };
        add(x, rider.y, z, c.heading, TOWED, look, this.normalAt(x, z), { lift: index, carrier: i, rider });
        continue;
      }
      // One, two or more to a chair, from the left, hung under the grip and rocking with it.
      const sat = Math.min(line.seats, 1 + (look % Math.max(1, line.seats)));
      const [rock, level] = [Math.sin(c.swing), Math.cos(c.swing)];
      const wide = 0.52;
      for (let n = 0; n < sat; n++) {
        const left = ((line.seats - 1) / 2 - n) * wide;
        const on = CHAIR_FEET_M * rock;
        add(c.x + k * left + s * on, c.y - CHAIR_FEET_M * level, c.z - s * left + k * on, c.heading, SITTING, look + n * 17, null);
      }
    }
  }

  private snow(x: number, z: number): number {
    return this.hill.terrain.elevationAt(x, z) + shapedHeight(this.world.shapes, x, z);
  }

  private normalAt(x: number, z: number): Point3 {
    const e = 0.8;
    const [dx, dz] = [(this.snow(x + e, z) - this.snow(x - e, z)) / (2 * e), (this.snow(x, z + e) - this.snow(x, z - e)) / (2 * e)];
    const long = Math.hypot(dx, 1, dz);
    return { x: -dx / long, y: 1 / long, z: -dz / long };
  }
}

/** Metres down a run after `t` seconds of the `down` it takes: getting going, a steady pace, and stopping. */
function gone(t: number, down: number, speed: number, lengthM: number): number {
  if (t <= 0) return 0;
  if (t >= down) return lengthM;
  if (t < START_S) return (speed * t * t) / (2 * START_S);
  const left = down - t;
  if (left < STOP_S) return lengthM - (speed * left * left) / (2 * STOP_S);
  return speed * (t - START_S / 2);
}

/** The frame a person is drawn in: `y` off the snow, `z` the way they face. */
export function personFrame({ x, y, z, heading, normal: n }: Pick<OtherPerson, 'x' | 'y' | 'z' | 'heading' | 'normal'>, out: Float32Array | number[], at = 0): void {
  const [s, k] = [Math.sin(heading), Math.cos(heading)];
  const along = s * n.x + k * n.z;
  let [fx, fy, fz] = [s - n.x * along, -n.y * along, k - n.z * along];
  const long = Math.hypot(fx, fy, fz) || 1;
  [fx, fy, fz] = [fx / long, fy / long, fz / long];
  const m = [n.y * fz - n.z * fy, n.z * fx - n.x * fz, n.x * fy - n.y * fx, 0, n.x, n.y, n.z, 0, fx, fy, fz, 0, x, y, z, 1];
  for (let i = 0; i < 16; i++) out[at + i] = m[i];
}
