import { describe, expect, it } from 'vitest';
import { groomingOf } from '../hill/grooming';
import { loadHart } from '../hill/hart.fixture';
import type { Gear } from './rider';
import { Riding, type RideEvent } from './riding';
import { standingTrees } from './world/forest';
import { createRideGround } from './world/rideGround';
import { buildRunField } from './world/runField';
import { snowShapes } from './world/snowShapes';
import { parkRails } from './world/village';

const hill = loadHart();
const ground = createRideGround(hill, {
  field: buildRunField(
    hill.runs.map((run) => ({ line: run.local, ...groomingOf(run) })),
    hill.terrain.localWidth,
    hill.terrain.localHeight,
  ),
  shapes: snowShapes(hill.runs),
  trees: standingTrees(hill),
  rails: parkRails(hill),
});

describe('riding Hart Highlands', () => {
  it.each(hill.runs.flatMap((run) => (['board', 'skis'] as Gear[]).map((gear) => [run.displayName, gear, run] as const)))(
    '%s can be ridden to the bottom in a tuck on a line down its middle (%s)',
    (_name, gear, { local }) => {
      const ride = new Riding(ground, { gravityScale: 1, dragScale: 1, turnScale: 1, boostStrength: 1, falls: true });
      ride.gear = gear;
      ride.place(local[0].x, local[0].z, Math.atan2(local[1].x - local[0].x, local[1].z - local[0].z));
      const events: RideEvent[] = [];
      let next = 1;
      let t = 0;
      for (; next < local.length && t < 60; t += 1 / 60) {
        const dx = local[next].x - ride.pos.x;
        const dz = local[next].z - ride.pos.z;
        if (Math.hypot(dx, dz) < 6) {
          next += 1;
          continue;
        }
        const off = Math.atan2(dx, dz) - ride.heading;
        const steer = ride.grounded ? Math.max(-1, Math.min(1, -3 * Math.atan2(Math.sin(off), Math.cos(off)))) : 0;
        events.push(...ride.step(1 / 60, { steer, tuck: true, brake: false, boost: false, grab: false }, { wing: false, suit: false }));
      }
      expect(next).toBe(local.length);
      expect(events.filter((e) => e.type === 'fall' || e.type === 'bump')).toEqual([]);
    },
  );

  it('has three rails, all clear of the snow', () => {
    expect(ground.rails).toHaveLength(3);
    for (const { a, b } of ground.rails) {
      for (let t = 0; t <= 1; t += 0.1) {
        const top = a.y + (b.y - a.y) * t;
        expect(top - ground.heightAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)).toBeGreaterThan(0.15);
      }
    }
  });
});
