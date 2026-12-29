/** Where a route can start and end, and where a ride starts. */

import type { RideStartOptions } from '../game/rideView';
import { DIFFICULTY_ORDER } from './format';
import type { Hill } from './loadHill';
import type { SkiRoute } from './router';
import type { LiftInfo, RunInfo, Vec2 } from './types';

export interface Place {
  id: string;
  label: string;
  group: 'Hill' | 'Runs' | 'Lifts';
  point: Vec2;
}

// All samples in a grid row share the same boundary intersections. Keep
// the original even-odd test, including its strict comparison at an edge.
function crossingsAt(z: number, ring: Vec2[]): number[] {
  const xs: number[] = [];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.z > z !== b.z > z) xs.push(((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x);
  }
  return xs.sort((a, b) => a - b);
}

/** Use lift stations for routing. Terrain extrema may lie far from any piste. */
function extremePoints(hill: Hill): { summit: Vec2; base: Vec2 } {
  if (hill.lifts.length) {
    const top = hill.lifts.reduce((a, b) => a.endElevation >= b.endElevation ? a : b);
    const bottom = hill.lifts.reduce((a, b) => a.startElevation <= b.startElevation ? a : b);
    return { summit: top.local[top.local.length - 1], base: bottom.local[0] };
  }
  const { terrain, boundary } = hill;
  const ring = boundary?.local ?? [];
  let summit: Vec2 = { x: terrain.localWidth / 2, z: terrain.localHeight / 2 };
  let base: Vec2 = { ...summit };
  let max = -Infinity;
  let min = Infinity;
  const scan = (constrain: boolean) => {
    for (let row = 0; row < terrain.height; row++) {
      const z = row * terrain.pixelSize;
      const xs = constrain ? crossingsAt(z, ring) : [];
      let next = 0;
      for (let col = 0; col < terrain.width; col++) {
        const x = col * terrain.pixelSize;
        if (constrain) {
          while (next < xs.length && xs[next] <= x) next++;
          if (next === xs.length) break;
          if ((xs.length - next) % 2 === 0) continue;
        }
        const h = terrain.heights[row * terrain.width + col];
        if (h > max) {
          max = h;
          summit = { x, z };
        }
        if (h < min) {
          min = h;
          base = { x, z };
        }
      }
    }
  };
  if (ring.length >= 3) scan(true);
  // A missing boundary or one entirely off the grid uses the whole grid.
  if (max === -Infinity) scan(false);
  return { summit, base };
}

/** Match the trail catalogue: one named piste across its OSM ways, unnamed ways stay distinct. */
export function groupedRuns(runs: RunInfo[]) {
  const groups = new Map<string, RunInfo[]>();
  for (const run of runs) {
    const key = run.name?.trim().toLowerCase() || run.id;
    const group = groups.get(key);
    if (group) group.push(run);
    else groups.set(key, [run]);
  }
  const rank = (r: RunInfo) => (DIFFICULTY_ORDER as readonly string[]).indexOf(r.difficulty);
  return Array.from(groups.values(), (parts) => ({
    parts,
    top: parts.reduce((a, b) => a.startElevation >= b.startElevation ? a : b),
    bottom: parts.reduce((a, b) => a.endElevation <= b.endElevation ? a : b),
    difficulty: parts.reduce((a, b) => rank(a) >= rank(b) ? a : b).difficulty,
  }));
}

/** The default trip, then both ends of every run and lift. */
export function hillPlaces(hill: Hill): Place[] {
  const { summit, base } = extremePoints(hill);
  const ends = (group: 'Runs' | 'Lifts', prefix: string, line: Vec2[], name: string, first: string, last: string): Place[] =>
    line.length < 2
      ? []
      : [
          { id: `${prefix}:${first}`, label: `${name} — ${first}`, group, point: line[0] },
          { id: `${prefix}:${last}`, label: `${name} — ${last}`, group, point: line[line.length - 1] },
        ];
  return [
    { id: 'hill:summit', label: hill.lifts.length ? 'Summit lift' : 'Summit', group: 'Hill', point: summit },
    { id: 'hill:base', label: 'Base', group: 'Hill', point: base },
    ...groupedRuns(hill.runs).flatMap(({ top, bottom }): Place[] => [
      { id: `run:${top.id}:top`, label: `${top.displayName} — top`, group: 'Runs', point: top.local[0] },
      { id: `run:${bottom.id}:bottom`, label: `${top.displayName} — bottom`, group: 'Runs', point: bottom.local[bottom.local.length - 1] },
    ]),
    ...hill.lifts.flatMap((lift) => ends('Lifts', `lift:${lift.id}`, lift.local, lift.displayName, 'base', 'top')),
  ];
}

function headingAlong(line: Vec2[]): number {
  const a = line[0];
  const b = line[1] ?? line[line.length - 1];
  if (!a || !b) return 0;
  return Math.atan2(b.x - a.x, b.z - a.z);
}

/** A ride from the top of a run, facing down it. */
export function rideFromRun(run: RunInfo): RideStartOptions {
  return {
    start: { ...run.local[0] },
    heading: headingAlong(run.local),
    runId: run.id,
    label: run.displayName,
    route: null,
  };
}

/** A ride that begins at the bottom of a lift, waiting to go up. */
export function rideFromLift(lift: LiftInfo): RideStartOptions {
  return {
    start: { ...lift.local[0] },
    heading: headingAlong(lift.local),
    liftId: lift.id,
    label: lift.displayName,
    route: null,
  };
}

/**
 * A ride along a planned route, facing the way it goes. It starts at the route's first run or lift: the
 * point asked for can be in the woods beside them (the highest ground of a hill often is), and what lies
 * between is a skate, where a rider left alone slides back.
 */
export function rideAlongRoute(route: SkiRoute, label: string): RideStartOptions {
  const first = route.steps.find((step) => step.kind === 'run' || step.kind === 'lift');
  const line = first?.geometry ?? route.geometry;
  const start = line[0] ?? route.requestedStart;
  // A line can repeat its first point.
  const next = line.find((p) => Math.hypot(p.x - start.x, p.z - start.z) > 1);
  return { route, start: { ...start }, label, ...(next && { heading: headingAlong([start, next]) }) };
}
