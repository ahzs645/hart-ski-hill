/**
 * What else stands on a ski hill, put where this hill's own map says it belongs: a sign with its name and colour at the
 * top of each named run, ropes to queue between at the chairs, and by the lowest station a trail map, ski racks and a
 * parked piste machine; a picnic shelter near the highest. A place is used only when it is clear of the runs, the
 * lifts, the trees and the houses, so a hill without room goes without. One mesh.
 */

import * as THREE from 'three';
import { difficultyStyle } from '../../hill/format';
import { groomingOf } from '../../hill/grooming';
import type { Hill } from '../../hill/loadHill';
import type { RunInfo, Vec2 } from '../../hill/types';
import { insideOrBy } from '../liftRide';
import type { RideWorld } from '../rideRenderer';
import { LineReach } from './forest';
import { letter } from './lifts/lettering';
import type { LiftLine } from './lifts/liftLine';
import { CREAM, DARK, GLASS, ORANGE, paint, painted, PALE, RED, Shapes, SNOW, STEEL, TIMBER, type P3, type Rgb } from './lifts/shapes';
import { endOf, placeOf, type End } from './lifts/terminals';
import { houseFootprints, stations } from './village';

const BAMBOO = paint('#c9a868');
const ROPE = paint('#d9702f');
const SIGN_HIGH_M = 2.05;

interface Spot {
  x: number;
  z: number;
  heading: number;
}

export function createFurniture(hill: Hill, { lifts, trees }: Pick<RideWorld, 'lifts' | 'trees'>): THREE.Mesh {
  const m = new Shapes();
  const { land } = hill;
  const snow = (x: number, z: number) => land.elevationAt(x, z);
  const houses = houseFootprints(hill).map((ring) => ring.map(([x, z]) => ({ x, z })));
  const halls = lifts.flatMap((lift) => [lift.bottom.outline, lift.top.outline]).filter((ring) => ring !== undefined);
  const runs = hill.runs.map((run) => new LineReach([run.local], groomingOf(run).halfWidthM + 2.5));
  // On past the top, where riders get off.
  const ropes = new LineReach(lifts.map((lift) => [lift.at(lift.bottom.wheel - lift.half), lift.at(lift.top.wheel + 30)]), 9);
  const used: (Vec2 & { reach: number })[] = [];
  /** Room for something `reach` metres about a place, on snow no steeper than `steep`; taken when there is. */
  const room = (x: number, z: number, reach: number, steep: number): boolean => {
    if (!hill.terrain.contains(x, z, -reach)) return false;
    const heights = [[reach, 0], [-reach, 0], [0, reach], [0, -reach]].map(([dx, dz]) => snow(x + dx, z + dz));
    if (Math.max(...heights) - Math.min(...heights) > steep * reach * 2) return false;
    if (runs.some((run) => run.near(x, z)) || ropes.near(x, z)) return false;
    if ([...houses, ...halls].some((ring) => insideOrBy(x, z, ring, reach + 1))) return false;
    if (used.some((p) => Math.hypot(p.x - x, p.z - z) < p.reach + reach)) return false;
    if (trees.some((tree) => Math.abs(tree.x - x) < reach + 2 && Math.hypot(tree.x - x, tree.z - z) < reach + tree.crownM * 0.4)) return false;
    used.push({ x, z, reach });
    return true;
  };
  /** The nearest place round a point with room, facing the point. */
  const near = (p: Vec2, reach: number, from: number, to: number, steep = 0.2): Spot | null => {
    for (let away = from; away <= to; away += 4)
      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI * 2 + away;
        const [x, z] = [p.x + Math.sin(angle) * away, p.z + Math.cos(angle) * away];
        if (room(x, z, reach, steep)) return { x, z, heading: Math.atan2(p.x - x, p.z - z) };
      }
    return null;
  };

  for (const run of hill.runs) runSign(m, run, snow);
  for (const lift of lifts) if (lift.kind === 'chair') maze(m, endOf(lift, false), (p) => !houses.some((ring) => insideOrBy(p.x, p.z, ring, 1)), snow);

  const roped = lifts.filter((lift) => lift.kind !== 'carpet');
  if (roped.length) {
    const base = roped.reduce((a, b) => (b.bottom.floor < a.bottom.floor ? b : a));
    const summit = roped.reduce((a, b) => (b.top.floor > a.top.floor ? b : a));
    const foot = front(base, false);
    const spots = { board: near(foot, 2.5, 6, 42), racks: near(foot, 3.5, 6, 46), machine: near(foot, 4.5, 14, 70) };
    const peak = near(front(summit, true), 4.5, 12, 70, 0.28);
    if (spots.board) mapBoard(m, hill, spots.board, snow);
    if (spots.racks) skiRacks(m, spots.racks, snow);
    if (spots.machine) pisteMachine(m, spots.machine, snow);
    if (peak) shelter(m, peak, snow);
  }
  return m.mesh('furniture', painted());
}

/** Beside a lift's end, on the side riders come and go. */
function front(lift: LiftLine, top: boolean): Vec2 {
  const end = endOf(lift, top);
  return placeOf(end, end.up * (lift.half + 5), 0);
}

const stand = (m: Shapes, { x, z, heading }: Spot, snow: (x: number, z: number) => number) => m.from(x, snow(x, z), z, heading);

/** At the top of a run, beside it: its name on a band of its rating's colour, read by a rider about to drop in. */
function runSign(m: Shapes, run: RunInfo, snow: (x: number, z: number) => number): void {
  if (!run.name) return;
  const { color } = difficultyStyle(run.difficulty);
  const [at] = stations(run.local, 1).slice(Math.min(6, Math.floor(run.lengthM / 4)));
  if (!at) return;
  const side = groomingOf(run).halfWidthM + 1.1;
  const [x, z] = [at.x - at.tz * side, at.z + at.tx * side];
  // Faces back up the run, turned a little towards it.
  m.from(x, snow(x, z), z, Math.atan2(-at.tx, -at.tz) - 0.35);
  for (const s of [1, -1]) m.tube([[s * 0.72, -0.6, 0], [s * 0.72, SIGN_HIGH_M + 0.1, 0]], 0.045, TIMBER, 6);
  m.box(0, SIGN_HIGH_M - 0.28, 0.03, 1.9, 0.56, 0.06, CREAM, SNOW);
  m.box(0, SIGN_HIGH_M - 0.68, 0.03, 1.9, 0.18, 0.06, paint(color));
  letter(m, run.name, 0, SIGN_HIGH_M - 0.28, 0.066, 0.3, 1.74, DARK);
}

/** Rope between bamboo poles along some points on the snow, sagging, with a flag now and then. */
function ropeFence(m: Shapes, line: readonly Vec2[], snow: (x: number, z: number) => number): void {
  m.from(0, 0, 0);
  const tops = line.map(({ x, z }): P3 => [x, snow(x, z) + 1.05, z]);
  tops.forEach(([x, y, z], i) => {
    m.tube([[x, y - 1.5, z], [x, y + 0.12, z]], 0.026, BAMBOO, 6);
    if (i === 0) return;
    for (const low of [0, 0.45]) {
      const [a, b] = [tops[i - 1], tops[i]];
      const mid: P3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - low - 0.09, (a[2] + b[2]) / 2];
      m.beam([a[0], a[1] - low, a[2]], mid, 0.022, 0.022, ROPE);
      m.beam(mid, [b[0], b[1] - low, b[2]], 0.022, 0.022, ROPE);
    }
  });
}

/** Three lanes to queue in, behind and beside the wheel, opening on to the line where a chair is boarded. */
function maze(m: Shapes, end: End, clear: (p: Vec2) => boolean, snow: (x: number, z: number) => number): void {
  const { half } = end.lift;
  const start = -half - 3;
  for (let lane = 0; lane < 4; lane++) {
    const x = end.up * (half - 2.6 + lane * 1.9);
    const line = [0, 3, 6, 9, 12].map((d) => placeOf(end, x, start - d)).filter(clear);
    if (line.length > 1) ropeFence(m, line, snow);
  }
}

/** The hill's trails on a board under a little roof: each run in its colour, as they lie on the map. */
function mapBoard(m: Shapes, hill: Hill, spot: Spot, snow: (x: number, z: number) => number): void {
  stand(m, spot, snow);
  const [wide, high] = [3.4, 2.1];
  const middle = 1.95;
  for (const s of [1, -1]) m.box(s * (wide / 2 + 0.12), 1.4, 0, 0.16, 3.9, 0.16, TIMBER);
  m.box(0, middle, 0, wide + 0.1, high + 0.1, 0.1, TIMBER);
  m.box(0, middle, 0.055, wide, high, 0.02, PALE);
  m.roof(0, 3.25, 0, wide + 0.9, 1.1, 0.3, TIMBER);
  letter(m, hill.meta.name, 0, middle + high / 2 - 0.17, 0.072, 0.17, wide - 0.4, DARK);
  const points = hill.runs.flatMap((run) => run.local);
  const [x0, x1] = [Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x))];
  const [z0, z1] = [Math.min(...points.map((p) => p.z)), Math.max(...points.map((p) => p.z))];
  const scale = Math.min((wide - 0.3) / (x1 - x0), (high - 0.55) / (z1 - z0));
  const line = (local: readonly Vec2[], colour: Rgb, width: number, z: number) => {
    const step = Math.max(1, Math.floor(local.length / 24));
    const at = local.filter((_, i) => i % step === 0 || i === local.length - 1).map((p): P3 => [(p.x - (x0 + x1) / 2) * scale, middle - 0.12 - (p.z - (z0 + z1) / 2) * scale, z]);
    for (let i = 1; i < at.length; i++) {
      const [a, b] = [at[i - 1], at[i]];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (long < 1e-4) continue;
      const [nx, ny] = [(-(b[1] - a[1]) / long) * width, ((b[0] - a[0]) / long) * width];
      m.face([[a[0] - nx, a[1] - ny, z], [b[0] - nx, b[1] - ny, z], [b[0] + nx, b[1] + ny, z], [a[0] + nx, a[1] + ny, z]], colour);
    }
  };
  for (const run of hill.runs) line(run.local, paint(difficultyStyle(run.difficulty).color), 0.011, 0.072);
  for (const lift of hill.lifts) line(lift.local, RED, 0.008, 0.076);
}

/** Racks with a few pairs of skis and a board left in them. */
function skiRacks(m: Shapes, spot: Spot, snow: (x: number, z: number) => number): void {
  const left = [[RED, PALE, null, DARK, ORANGE], [null, PALE, RED, null, DARK]] as const;
  left.forEach((skis, row) => {
    stand(m, spot, snow);
    const z = row * 2 - 1;
    for (const s of [1, -1]) {
      m.beam([s * 1.4, -0.4, z - 0.35], [s * 1.4, 1.1, z], 0.07, 0.07, TIMBER);
      m.beam([s * 1.4, -0.4, z + 0.35], [s * 1.4, 1.1, z], 0.07, 0.07, TIMBER);
    }
    m.beam([-1.5, 1.1, z], [1.5, 1.1, z], 0.09, 0.09, TIMBER);
    skis.forEach((colour, i) => {
      if (!colour) return;
      const x = (i - 2) * 0.52;
      for (const s of [1, -1]) m.beam([x + s * 0.06, -0.05, z + 0.42], [x + s * 0.05, 1.62, z + 0.02], 0.09, 0.02, colour);
    });
  });
}

/** A piste machine, parked: tracks, a cab, a blade in front and a tiller behind. */
function pisteMachine(m: Shapes, spot: Spot, snow: (x: number, z: number) => number): void {
  stand(m, spot, snow);
  for (const s of [1, -1]) {
    const x = s * 1.45;
    const track = (w: number): P3[] => [[x + w, 0.02, 1.7], [x + w, 0.42, 2.3], [x + w, 0.86, 2.1], [x + w, 0.86, -2], [x + w, 0.42, -2.3], [x + w, 0.02, -1.7]];
    m.loft([track(-0.55), track(0.55)], () => DARK);
    for (const z of [-1.5, -0.75, 0, 0.75, 1.5]) m.wheel(x + s * 0.56, 0.42, z, 0.3, 0.05, STEEL, 10);
  }
  m.box(0, 0.95, -0.1, 2.2, 0.6, 4, RED);
  const cab = (y: number, w: number, z0: number, z1: number): P3[] => [[w, y, z1], [-w, y, z1], [-w, y, z0], [w, y, z0]];
  m.loft([cab(1.24, 1.15, -0.2, 1.75), cab(1.62, 1.15, -0.2, 1.75), cab(2.5, 0.95, -0.1, 1.2), cab(2.62, 0.95, -0.1, 1.2)], (i) => (i === 1 ? GLASS : RED), SNOW);
  m.box(0, 1.5, -1.2, 1.9, 0.55, 1.5, STEEL, SNOW);
  for (const s of [1, -1]) {
    m.beam([s * 0.7, 0.75, 1.9], [s * 0.7, 0.5, 3], 0.14, 0.16, STEEL);
    m.box(s * 0.6, 2.7, 1.05, 0.3, 0.14, 0.14, PALE);
  }
  m.box(0, 0.5, 3.05, 4.4, 0.95, 0.12, STEEL);
  for (const s of [1, -1]) m.beam([s * 2.15, 0.5, 3.05], [s * 2.6, 0.5, 3.45], 0.1, 0.95, STEEL);
  m.beam([0, 0.75, -2], [0, 0.5, -3], 0.3, 0.2, STEEL);
  m.tube([[-2.2, 0.3, -3.1], [2.2, 0.3, -3.1]], 0.26, DARK, 10);
  m.box(0, 0.55, -3.1, 4.5, 0.12, 0.8, RED, SNOW);
}

/** A roof on posts with a table and benches under it. */
function shelter(m: Shapes, spot: Spot, snow: (x: number, z: number) => number): void {
  stand(m, spot, snow);
  const feet = [1, -1].flatMap((i) => [1, -1].map((k) => [i * 2.4, k * 1.8] as const));
  for (const [x, z] of feet) {
    m.box(x, 0.6, z, 0.2, 3.6, 0.2, TIMBER);
    m.beam([x, 1.75, z], [x * 0.7, 2.35, z], 0.12, 0.12, TIMBER);
  }
  // A wall against the wind.
  m.box(0, 0.75, -1.8, 4.6, 1.7, 0.12, TIMBER);
  m.roof(0, 2.4, 0, 6, 4.8, 1, TIMBER);
  m.box(0, 0.78, 0, 2.2, 0.08, 0.85, TIMBER, SNOW);
  for (const s of [1, -1]) {
    m.box(0, 0.46, s * 0.85, 2.2, 0.07, 0.3, TIMBER);
    m.beam([s * 0.8, -0.3, -0.85], [s * 0.8, 0.75, 0.2], 0.08, 0.08, TIMBER);
    m.beam([s * 0.8, -0.3, 0.85], [s * 0.8, 0.75, -0.2], 0.08, 0.08, TIMBER);
  }
}
