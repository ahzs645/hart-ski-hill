import { describe, expect, it } from 'vitest';
import type { Hill } from '../hill/loadHill';
import { loadPackage } from '../hill/package.fixture';
import { SkiRouter } from '../hill/router';
import { Autopilot, legsOfRoute, legsOfRun, type WatchLeg } from './autopilot';
import type { Gear } from './rider';
import { Riding, type RideEvent, type RideGround } from './riding';
import { standingTrees } from './world/forest';
import { createRideGround } from './world/rideGround';
import { groomedLines, RunFields } from './world/runField';
import { snowShapes } from './world/snowShapes';
import { parkRails } from './world/village';

const groundOf = (hill: Hill): RideGround => {
  const fields = new RunFields(groomedLines(hill.runs), hill.terrain.localWidth, hill.terrain.localHeight);
  return createRideGround(hill, { field: fields.field, fields, shapes: snowShapes(hill.runs), trees: standingTrees(hill), rails: parkRails(hill) });
};

/** Rides the legs with nobody at the controls; a lift sets the rider down at its top. */
function watch(ground: RideGround, legs: WatchLeg[], gear: Gear, most = 900) {
  const ride = new Riding(ground, { gravityScale: 1, dragScale: 1, turnScale: 1, boostStrength: 1, falls: true });
  ride.gear = gear;
  const [a, b] = legs[0].line;
  ride.place(a.x, a.z, Math.atan2(b.x - a.x, b.z - a.z));
  const pilot = new Autopilot(legs, ground);
  const events: RideEvent[] = [];
  const steers: number[] = [];
  const puts: string[] = [];
  const lifts: string[] = [];
  let [t, metres, checks, braking, edged] = [0, 0, 0, false, 0];
  for (; t < most; t += 1 / 60) {
    const next = pilot.next(1 / 60, ride);
    if (next.kind === 'over') break;
    if (next.kind === 'put') {
      puts.push(next.why);
      ride.place(next.x, next.z, next.heading);
      continue;
    }
    if (next.kind === 'lift') {
      const line = legs.find((leg) => leg.liftId === next.id)!.line;
      lifts.push(next.id);
      ride.place(line[line.length - 1].x, line[line.length - 1].z, ride.heading);
      pilot.leftLift();
      continue;
    }
    events.push(...ride.step(1 / 60, next.input, { wing: false, suit: false }));
    steers.push(next.input.steer);
    metres += ride.speed / 60;
    if (Math.abs(ride.edge) > 0.4) edged += 1 / 60;
    if (next.input.brake && !braking) checks++;
    braking = next.input.brake;
  }
  const count = (type: RideEvent['type']) => events.filter((e) => e.type === type).length;
  return { ride, t, metres, checks, steers, puts, lifts, falls: count('fall'), bumps: count('bump'), poles: count('pole'), over: pilot.over, edged: edged / Math.max(t, 1) };
}

const gears: Gear[] = ['board', 'skis'];

describe('a ride with nobody at the controls', () => {
  for (const id of ['hart-highlands', 'revelstoke']) {
    const hill = loadPackage(id);
    const ground = groundOf(hill);
    // Every run of a small hill; of a large one, some of each difficulty.
    const each = new Map<string, number>();
    const runs = hill.runs.filter((run) => {
      const n = (each.get(run.difficulty) ?? 0) + 1;
      each.set(run.difficulty, n);
      return run.lengthM > 80 && !run.gladed && (hill.runs.length < 20 || (run.lengthM < 1800 && n % 9 === 1));
    });

    it.each(gears)(`gets to the bottom of the runs of ${id} on its feet (%s)`, (gear) => {
      const all = runs.map((run) => {
        const legs = legsOfRun(hill, run.id);
        const seen = watch(ground, legs, gear);
        const { local } = legs.reduce((_, leg) => ({ local: leg.line }), { local: run.local });
        const end = local[local.length - 1];
        return { name: run.displayName, ...seen, short: Math.hypot(seen.ride.pos.x - end.x, seen.ride.pos.z - end.z) };
      });
      expect(all.filter((a) => !a.over).map((a) => a.name)).toEqual([]);
      expect(all.filter((a) => a.short > 35).map((a) => `${a.name} ${a.short}`)).toEqual([]);
      // Skied on its edges, not run straight down.
      expect(all.reduce((n, a) => n + a.edged, 0) / all.length).toBeGreaterThan(0.15);
      expect(all.reduce((n, a) => n + a.falls + a.bumps, 0)).toBeLessThanOrEqual(Math.ceil(all.length / 8));
    }, 60_000);

    it(`follows a planned route of ${id}, up its lifts and down its runs`, () => {
      const lift = hill.lifts[0].local[0];
      const router = new SkiRouter(hill);
      const [route, end] = [...hill.runs]
        .filter((r) => r.lengthM > 200)
        .sort((a, b) => b.startElevation - a.startElevation)
        .map((run) => [router.findRoute(lift, run.local[run.local.length - 1]), run.local[run.local.length - 1]] as const)
        .find(([found]) => found?.steps.some((step) => step.kind === 'lift') && found.steps.at(-1)?.kind === 'run')!;
      const legs = legsOfRoute(hill, route!);
      const seen = watch(ground, legs, 'skis', 2400);
      expect(seen.over).toBe(true);
      expect(seen.lifts).toEqual(legs.filter((leg) => leg.kind === 'lift').map((leg) => leg.liftId));
      expect(Math.hypot(seen.ride.pos.x - end.x, seen.ride.pos.z - end.z)).toBeLessThan(30);
    }, 60_000);
  }

  it('turns unevenly, both ways, and the same way each time', () => {
    const line = Array.from({ length: 41 }, (_, i) => ({ x: 0, z: i * 10 }));
    const plane: RideGround = {
      heightAt: (_x, z) => 500 - z * 0.25, slopeAt: () => ({ slopeX: 0, slopeZ: -0.25 }), surfaceAt: () => ({ groomed: 1, firm: 0.3 }),
      clamp: (p) => p, treeAt: () => null, rails: [],
    };
    const legs: WatchLeg[] = [{ kind: 'ride', line, halfWidthM: 7, pace: 13 }];
    const seen = watch(plane, legs, 'skis');
    expect(seen.steers).toEqual(watch(plane, legs, 'skis').steers);
    // The gaps between changes of side.
    const turns: number[] = [];
    let since = 0;
    seen.steers.forEach((steer, i) => {
      since++;
      if (i && Math.sign(steer) !== Math.sign(seen.steers[i - 1])) {
        turns.push(since / 60);
        since = 0;
      }
    });
    const real = turns.filter((s) => s > 0.4);
    expect(real.length).toBeGreaterThan(8);
    expect(Math.max(...real) / Math.min(...real)).toBeGreaterThan(1.5);
    expect(seen.poles).toBeGreaterThan(5);
    expect(seen.checks).toBeGreaterThan(2);
  });
});
