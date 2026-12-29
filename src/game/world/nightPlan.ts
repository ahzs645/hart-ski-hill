/**
 * The hill's lamps by night, planned once for both pictures: posts along the runs that are lit, and a lamp at each end
 * of a lift. Where the host knows where a hill's own posts stand (`Hill.lampPosts`) they are drawn there; else where they
 * go is this game's reading, as its runs' widths are, and which runs have them is the host's to say (`RideDress.floodlights`).
 */

import { groomingOf } from '../../hill/grooming';
import type { Hill } from '../../hill/loadHill';
import type { RunInfo, Vec2 } from '../../hill/types';
import { insideOrBy } from '../liftRide';
import type { LinearRgb, Point3, RideConditions, RideDress, RideWorld } from '../rideRenderer';
import type { LiftLine } from './lifts/liftLine';
import { endOf, placeOf } from './lifts/terminals';
import { LineReach } from './lineReach';
import { houseFootprints, stations } from './village';

/** One lamp: where its light comes from, the way it points (a unit vector), and what holds it up. */
export interface NightLamp {
  at: Point3;
  toward: Point3;
  /** The middle of its light on the snow. */
  pool: Point3;
  /** Half across the light on the snow, metres. */
  poolM: number;
  kind: 'post' | 'station';
  /** The snow at the foot of a post. */
  foot?: Point3;
}

/** Metres from one post to the next along a run, how far outside the groomed snow it stands, and how high its lamp is. */
export const POST_STEP_M = 44;
const POST_ASIDE_M = 1.8;
export const POST_HIGH_M = 11;
/** Two posts of neighbouring runs no nearer than this. */
const POST_APART_M = 24;

/** A hill's own posts: how finely the runs are searched for the snow each lights, how far off that may be, and its arm. */
const AIM_STEP_M = 4;
const AIM_FAR_M = 16;
const ARM_M = 1.2;
/** Where such a post may stand instead, nearest first, metres. */
const STEPS_OUT: readonly (readonly [number, number])[] = [0, 1.5, 3, 4.5, 6].flatMap((r) =>
  Array.from({ length: r ? 8 : 1 }, (_, i): [number, number] => [Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r]),
);

/** Half across the light of a post on the snow, metres: past half way to the next, so a lit run is lit all along. */
const POST_POOL_M = 38;

/** A lamp's light, linear, and its cone: how far it reaches and half its width. Warm, against a night that is blue. */
export const NIGHT_LAMP = { colour: [1, 0.77, 0.6] as LinearRgb, reachM: 80, halfAngleDegrees: 74 } as const;

/** How far the lamps are up: none while the sun is above 1°, all of it at 5° under. */
export function lampShare({ sun }: Pick<RideConditions, 'sun'>): number {
  const t = Math.min(1, Math.max(0, (1 - sun.elevationDegrees) / 6));
  return t * t * (3 - 2 * t);
}

/** Which runs have posts placed along them. A glade is never lit: its trees stand in the way. */
export function litRuns(runs: readonly RunInfo[], floodlights: RideDress['floodlights']): RunInfo[] {
  if (floodlights === 'none') return [];
  return runs.filter((run) => !run.gladed && (floodlights === 'groomed' || run.lit));
}

const aimed = (at: Point3, to: Point3): Point3 => {
  const [x, y, z] = [to.x - at.x, to.y - at.y, to.z - at.z];
  const far = Math.hypot(x, y, z) || 1;
  return { x: x / far, y: y / far, z: z / far };
};

export function planNightLamps(
  hill: Hill,
  { lifts, trees }: Pick<RideWorld, 'lifts' | 'trees'>,
  floodlights: RideDress['floodlights'],
): NightLamp[] {
  const lamps = lifts.flatMap((lift) => (lift.kind === 'carpet' ? [] : [stationLamp(lift, false), stationLamp(lift, true)]));
  // Where a hill's own posts are known, what is known of it is those alone.
  const own = floodlights === 'none' ? [] : hill.lampPosts ?? [];
  const lit = own.length && floodlights === 'mapped' ? [] : litRuns(hill.runs, floodlights);
  if (!lit.length && !own.length) return lamps;

  const snow = (x: number, z: number) => hill.land.elevationAt(x, z);
  // A post stands clear of every run's groomed snow, not only its own.
  const onRun = hill.runs.filter((run) => !run.gladed).map((run) => new LineReach([run.local], groomingOf(run).halfWidthM + POST_ASIDE_M - 0.3));
  const underRope = new LineReach(hill.lifts.map((lift) => lift.local), 6);
  const walls = [...houseFootprints(hill).map((ring) => ring.map(([x, z]) => ({ x, z }))), ...lifts.flatMap((lift) => [lift.bottom.outline, lift.top.outline]).filter((ring) => ring !== undefined)];
  const crowns = new Near(trees.map((tree) => ({ x: tree.x, z: tree.z, reach: tree.crownM * 0.5 + 0.4 })), 12);
  const posts = new Near([], POST_APART_M);
  const free = ({ x, z }: Vec2) =>
    hill.terrain.contains(x, z, 0) && !onRun.some((run) => run.near(x, z)) && !underRope.near(x, z) && !crowns.any(x, z) && !posts.any(x, z) && !walls.some((ring) => insideOrBy(x, z, ring, 1.5));

  const pistes = hill.runs.filter((run) => !run.gladed).map((run) => stations(run.local, AIM_STEP_M));
  // This game's trees and stations are a little off the real ones: a post inside one steps out of it.
  const inside = (x: number, z: number) => crowns.any(x, z) || walls.some((ring) => insideOrBy(x, z, ring, 0.6));
  for (const spot of own) {
    if (!hill.terrain.contains(spot.x, spot.z, 0)) continue;
    const stand = STEPS_OUT.map(([dx, dz]) => ({ x: spot.x + dx, z: spot.z + dz })).find(({ x, z }) => !inside(x, z)) ?? spot;
    const foot = { ...stand, y: snow(stand.x, stand.z) };
    const to = litSnow(foot, pistes);
    const far = Math.hypot(to.x - foot.x, to.z - foot.z) || 1;
    const at = { x: foot.x + ((to.x - foot.x) / far) * ARM_M, y: foot.y + POST_HIGH_M, z: foot.z + ((to.z - foot.z) / far) * ARM_M };
    const pool = { ...to, y: snow(to.x, to.z) };
    lamps.push({ at, toward: aimed(at, pool), pool, poolM: POST_POOL_M, kind: 'post', foot });
    posts.add({ ...stand, reach: POST_APART_M });
  }

  for (const run of lit) {
    const out = groomingOf(run).halfWidthM + POST_ASIDE_M;
    let side = 1;
    for (const { x, z, tx, tz } of stations(run.local, POST_STEP_M)) {
      // From one side and then the other, or the side with room.
      const spot = [side, -side].map((s) => ({ x: x - tz * out * s, z: z + tx * out * s })).find(free);
      if (!spot) continue;
      side = -side;
      const foot = { ...spot, y: snow(spot.x, spot.z) };
      const at = { x: foot.x + (x - foot.x) * 0.12, y: foot.y + POST_HIGH_M, z: foot.z + (z - foot.z) * 0.12 };
      // Down on to the middle of the run and a little down it, away from the eyes of who comes down.
      const pool = { x: x + tx * 5, y: snow(x + tx * 5, z + tz * 5), z: z + tz * 5 };
      lamps.push({ at, toward: aimed(at, pool), pool, poolM: POST_POOL_M, kind: 'post', foot });
      posts.add({ ...spot, reach: POST_APART_M });
    }
  }
  return lamps;
}

/** The snow a hill's own post lights: no source says which way its lamp points, so the nearest run, or down the one it stands on. */
function litSnow(foot: Vec2, pistes: readonly ReturnType<typeof stations>[]): Vec2 {
  let [near, away] = [{ x: foot.x, z: foot.z + 1, tx: 0, tz: 1 }, Infinity];
  for (const piste of pistes)
    for (const at of piste) {
      const d = Math.hypot(at.x - foot.x, at.z - foot.z);
      if (d < away) [near, away] = [at, d];
    }
  if (away < 3) return { x: foot.x + near.tx * 8, z: foot.z + near.tz * 8 };
  const share = Math.min(1, AIM_FAR_M / away);
  return { x: foot.x + (near.x - foot.x) * share, z: foot.z + (near.z - foot.z) * share };
}

/** Under a station's roof, or on a drag lift's mast: straight down on to where riders get on or off. */
function stationLamp(lift: LiftLine, top: boolean): NightLamp {
  const end = endOf(lift, top);
  const ahead = lift.kind === 'drag' ? 1.2 : Math.min(end.deep, Math.abs(end.at.step - end.at.wheel));
  const { x, z } = placeOf(end, lift.kind === 'drag' ? 0 : end.up * lift.half, ahead);
  const floor = end.at.floor;
  return { at: { x, y: floor + end.rope - 0.35, z }, toward: { x: 0, y: -1, z: 0 }, pool: { x, y: floor, z }, poolM: 13, kind: 'station' };
}

/** Whether a place lies within the reach of any of some spots, asking only those near it. No reach may pass `mostM`. */
class Near {
  private readonly cells = new Map<string, (Vec2 & { reach: number })[]>();

  constructor(spots: readonly (Vec2 & { reach: number })[], private readonly mostM: number) {
    for (const spot of spots) this.add(spot);
  }

  add(spot: Vec2 & { reach: number }): void {
    const key = `${Math.floor(spot.x / this.mostM)},${Math.floor(spot.z / this.mostM)}`;
    const cell = this.cells.get(key);
    if (cell) cell.push(spot);
    else this.cells.set(key, [spot]);
  }

  any(x: number, z: number): boolean {
    const [c, r] = [Math.floor(x / this.mostM), Math.floor(z / this.mostM)];
    for (let i = -1; i <= 1; i++)
      for (let k = -1; k <= 1; k++)
        if (this.cells.get(`${c + i},${r + k}`)?.some((spot) => Math.hypot(spot.x - x, spot.z - z) < spot.reach)) return true;
    return false;
  }
}

/** How far from the rider a lamp still lights things by itself, when there are few enough of them. */
export const LAMP_NEAR_M = 125;

export interface NearLamps {
  lamps: { lamp: NightLamp; share: number }[];
  /** Past this many metres no lamp has any share: their light is the pools' alone. */
  reachM: number;
}

/**
 * The lamps nearest a place, at most `most`, each with its share of its own light: all of it close by and none at
 * `reachM`, where the next one not taken stands or nearer. So none is ever seen to come on or go out.
 */
export function nearestLamps(lamps: readonly NightLamp[], at: { x: number; z: number }, most: number): NearLamps {
  const found: { lamp: NightLamp; away: number }[] = [];
  for (const lamp of lamps) {
    const away = Math.hypot(lamp.at.x - at.x, lamp.at.z - at.z);
    if (away > LAMP_NEAR_M || (found.length > most && away >= found[most].away)) continue;
    let i = found.length;
    while (i > 0 && found[i - 1].away > away) i--;
    found.splice(i, 0, { lamp, away });
    if (found.length > most + 1) found.pop();
  }
  const reachM = found.length > most ? found[most].away : LAMP_NEAR_M;
  const lit = found.slice(0, most).map(({ lamp, away }) => {
    const t = Math.min(1, Math.max(0, (reachM - away) / (reachM * 0.35)));
    return { lamp, share: t * t * (3 - 2 * t) };
  });
  return { lamps: lit.filter(({ share }) => share > 0), reachM };
}
