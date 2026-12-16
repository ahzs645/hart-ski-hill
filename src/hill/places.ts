/** Where a route can start and end, and where a ride starts. */

import type { RideStartOptions } from '../game/rideView';
import type { Hill } from './loadHill';
import type { SkiRoute } from './router';
import type { RunInfo, Vec2 } from './types';

export interface Place {
  id: string;
  label: string;
  group: 'Hill' | 'Runs' | 'Lifts';
  point: Vec2;
}

function pointInPolygon(p: Vec2, ring: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Highest and lowest sampled ground point inside the hill boundary (or whole grid). */
function extremePoints(hill: Hill): { summit: Vec2; base: Vec2 } {
  const { terrain, boundary } = hill;
  const ring = boundary?.local ?? [];
  let summit: Vec2 = { x: terrain.localWidth / 2, z: terrain.localHeight / 2 };
  let base: Vec2 = { ...summit };
  let max = -Infinity;
  let min = Infinity;
  let found = false;

  for (let row = 0; row < terrain.height; row++) {
    for (let col = 0; col < terrain.width; col++) {
      const point = { x: col * terrain.pixelSize, z: row * terrain.pixelSize };
      if (ring.length >= 3 && !pointInPolygon(point, ring)) continue;
      found = true;
      const h = terrain.heights[row * terrain.width + col];
      if (h > max) {
        max = h;
        summit = point;
      }
      if (h < min) {
        min = h;
        base = point;
      }
    }
  }

  if (!found) {
    // Boundary may not align with the grid: fall back to an unconstrained scan.
    for (let row = 0; row < terrain.height; row++) {
      for (let col = 0; col < terrain.width; col++) {
        const h = terrain.heights[row * terrain.width + col];
        const point = { x: col * terrain.pixelSize, z: row * terrain.pixelSize };
        if (h > max) {
          max = h;
          summit = point;
        }
        if (h < min) {
          min = h;
          base = point;
        }
      }
    }
  }
  return { summit, base };
}

/** The summit and base of the hill, then both ends of every run and lift. */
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
    { id: 'hill:summit', label: 'Summit', group: 'Hill', point: summit },
    { id: 'hill:base', label: 'Base', group: 'Hill', point: base },
    ...hill.runs.flatMap((run) => ends('Runs', `run:${run.id}`, run.local, run.displayName, 'top', 'bottom')),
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

/** A ride along a planned route. */
export function rideAlongRoute(route: SkiRoute, label: string): RideStartOptions {
  return { route, start: route.requestedStart, label };
}
