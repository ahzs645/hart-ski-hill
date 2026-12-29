import { describe, expect, it } from 'vitest';
import { groomingOf } from '../../hill/grooming';
import { loadHart } from '../../hill/hart.fixture';
import { LOOKS, Wardrobe } from '../figure/otherFigures';
import { LiftCarriers, OtherPeopleParts } from '../rideParts';
import { RIDE_DRESS, type RideViewpoint } from '../rideRenderer';
import { clearTrees, standingTrees } from './forest';
import { planLifts } from './lifts/plan';
import { Others, personFrame, SITTING, STANCES, STAND, TOWED } from './others';
import { shapedHeight, snowShapes } from './snowShapes';

const hill = loadHart();
const world = { lifts: planLifts(hill), shapes: snowShapes(hill.runs), trees: standingTrees(hill, clearTrees(hill)) };
const others = new Others(hill, world, 'many');
const middle = hill.runs[0].local[hill.runs[0].local.length >> 1];
const far = { x: 1e6, y: 0, z: 1e6 };
const eye = { x: middle.x, y: 900, z: middle.z };
/** From high over the hill, looking down: everybody is in sight. */
const view = (clock: number, rider = far): RideViewpoint => ({ eye, target: { ...eye, y: 0 }, rider, riderInView: false, clock });
const seen = (clock: number, rider = far) => others.shown(view(clock, rider), 1000);

describe('the other people on the hill', () => {
  it('are none when nobody is asked for, and more on a busy day', () => {
    expect(new Others(hill, world, 'none').shown(view(10), 1000)).toEqual({ people: [], towed: [] });
    const few = new Others(hill, world, 'some').shown(view(10), 1000).people.length;
    expect(few).toBeGreaterThan(8);
    expect(seen(10).people.length).toBeGreaterThan(few * 1.6);
  });

  it('are where the clock says, whoever asks and in whatever order', () => {
    const first = seen(321.5);
    seen(9);
    expect(new Others(hill, world, 'many').shown(view(321.5), 1000)).toEqual(first);
  });

  it('ski on groomed snow, on its surface, no faster than people do, and never jump but at the end of a run', () => {
    const grooms = hill.runs.filter((run) => !run.gladed);
    const near = (x: number, z: number) =>
      Math.min(...grooms.map((run) => {
        let least = Infinity;
        for (let i = 1; i < run.local.length; i++) {
          const [a, b] = [run.local[i - 1], run.local[i]];
          const [dx, dz] = [b.x - a.x, b.z - a.z];
          const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
          least = Math.min(least, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
        }
        return least - groomingOf(run).halfWidthM;
      }));
    const step = 0.1;
    let moving = 0;
    for (let clock = 0; clock < 60; clock += 7.3) {
      const now = seen(clock).people.filter(({ stance }) => stance < STAND);
      const next = seen(clock + step).people.filter(({ stance }) => stance < TOWED);
      for (const p of now) {
        moving++;
        expect(near(p.x, p.z)).toBeLessThan(1);
        expect(p.y).toBeCloseTo(hill.terrain.elevationAt(p.x, p.z) + shapedHeight(world.shapes, p.x, p.z), 6);
        const went = Math.min(...next.filter(({ look }) => look === p.look).map((q) => Math.hypot(q.x - p.x, q.z - p.z)));
        expect(went / step).toBeLessThan(18);
      }
    }
    expect(moving).toBeGreaterThan(100);
  });

  it('lean into the turn they are making', () => {
    let into = 0;
    let out = 0;
    for (let clock = 0; clock < 40; clock += 3.1) {
      const later = seen(clock + 0.2).people;
      for (const p of seen(clock).people) {
        if (p.stance !== 0 && p.stance !== STAND - 1) continue;
        const q = later.find((one) => one.look === p.look && Math.hypot(one.x - p.x, one.z - p.z) < 4);
        if (!q) continue;
        // A heading that grows turns left; the first stance leans left and the last right.
        const turned = Math.atan2(Math.sin(q.heading - p.heading), Math.cos(q.heading - p.heading));
        if (turned > 0 === (p.stance === 0)) into++;
        else out++;
      }
    }
    expect(into).toBeGreaterThan(20);
    expect(out).toBeLessThan(into * 0.05);
  });

  it('go up the lifts, each on a bar of their own that is drawn in their hand and not hanging', () => {
    const shown = seen(100);
    expect(shown.towed.length).toBeGreaterThan(3);
    expect(shown.people.filter(({ stance }) => stance === TOWED)).toHaveLength(shown.towed.length);
    const carriers = new LiftCarriers(world.lifts, RIDE_DRESS);
    const drums = (towed = shown.towed) => {
      const out = carriers.transforms(view(100), undefined, false, towed);
      return carriers.parts.filter((part, i) => part.id.includes('held-drum') && out[i * 16 + 15] === 1).length;
    };
    expect(drums([])).toBe(0);
    expect(drums()).toBe(Math.min(12, shown.towed.length));
    // The rider's own bar carries nobody else.
    const [{ lift, carrier }] = shown.towed;
    const mine = others.shown({ ...view(100), seat: { kind: 'tow', lift, carrier, bar: 0 } }, 1000).towed;
    expect(mine.some((one) => one.lift === lift && one.carrier === carrier)).toBe(false);
  });

  it('keep out of the rider', () => {
    const [p] = seen(50).people.filter(({ stance }) => stance < STAND);
    for (const by of [0, 0.4, 1.5]) {
      const rider = { x: p.x + by, y: p.y, z: p.z };
      for (const q of seen(50, rider).people) if (q.stance <= STAND) expect(Math.hypot(q.x - rider.x, q.z - rider.z)).toBeGreaterThan(1.1);
    }
  });

  it('stand square to the snow, facing the way they go', () => {
    for (const p of seen(77).people.slice(0, 40)) {
      const m: number[] = [];
      personFrame(p, m);
      const column = (i: number) => m.slice(i * 4, i * 4 + 3);
      for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) expect(column(a).reduce((sum, v, i) => sum + v * column(b)[i], 0)).toBeCloseTo(0, 6);
      for (const i of [0, 1, 2]) expect(Math.hypot(...column(i))).toBeCloseTo(1, 6);
      expect(m[8] * Math.sin(p.heading) + m[10] * Math.cos(p.heading)).toBeGreaterThan(0.7);
    }
  });
});

describe('their figures', () => {
  it('are a few thousand corners, as tall as people, in clothes of their own', () => {
    for (const [cell, most] of [[0.035, 8000], [0.06, 4500], [0.11, 2200]]) {
      const wardrobe = new Wardrobe(cell);
      for (const stance of [0, 3, STAND, TOWED, SITTING]) {
        const { positions, normals, colors, indices } = wardrobe.figure(0, stance);
        expect(positions.length / 3).toBeLessThan(most);
        expect(Math.max(...indices)).toBeLessThan(positions.length / 3);
        for (const list of [positions, normals, colors]) expect(list.every(Number.isFinite)).toBe(true);
        const ys = positions.filter((_, i) => i % 3 === 1);
        expect(Math.max(...ys)).toBeGreaterThan(1);
        expect(Math.max(...ys)).toBeLessThan(2.1);
      }
      const [red, gold] = [wardrobe.figure(0, 3).colors, wardrobe.figure(1, 3).colors];
      expect(red.filter((v, i) => Math.abs(v - gold[i]) > 0.05).length).toBeGreaterThan(red.length * 0.1);
    }
  });

  it('are handed to an engine for each look and stance, nothing for those not shown, and none for an empty hill', () => {
    expect(new OtherPeopleParts(false).parts).toHaveLength(0);
    const parts = new OtherPeopleParts(true);
    expect(parts.parts).toHaveLength(LOOKS.length * STANCES * 4);
    const out = parts.transforms(others.shown(view(20), parts.most));
    const shown = parts.parts.filter((_, i) => out[i * 16 + 15] === 1).length;
    expect(shown).toBeGreaterThan(12);
    expect(shown).toBeLessThanOrEqual(LOOKS.length * 4);
  });
});
