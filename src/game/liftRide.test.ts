import { describe, expect, it } from 'vitest';
import { CABIN_FLOOR_M, CHAIR_FEET_M, LiftRide } from './liftRide';
import { LiftLine } from './world/lifts/liftLine';

// Up a slope of one in eight, level past the top.
const snow = (_x: number, z: number) => 500 + Math.min(Math.max(0, -z), 900) * 0.125;
const ground = {
  heightAt: snow,
  slopeAt: (_x: number, z: number) => ({ slopeX: 0, slopeZ: z < 0 && z > -900 ? -0.125 : 0 }),
  treeAt: () => null,
};
const lift = (aerialway: string, long = 900) =>
  new LiftLine({ id: aerialway, name: aerialway, aerialway, line: [{ x: 0, z: 0 }, { x: 0, z: -long }] }, { groundAt: snow });
const apart = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** The whole ride, a frame at a time. */
function ride(line: LiftLine, start = 137.3) {
  const on = new LiftRide(line, 0, ground, start);
  const places = [];
  for (let t = start; ; t += 1 / 60) {
    const place = on.at(t);
    places.push({ t, ...place });
    if (place.over || t > start + 1200) break;
  }
  return { on, places };
}

describe('riding a lift', () => {
  for (const kind of ['chair_lift', 'gondola', 't-bar', 'magic_carpet'])
    it(`goes up a ${kind} without a jump, and ends clear of it on the snow`, () => {
      const { on, places } = ride(lift(kind, kind === 'magic_carpet' ? 100 : 900));
      for (let i = 1; i < places.length; i++) {
        expect(apart(places[i], places[i - 1]), `${kind} at ${places[i].t}`).toBeLessThan(0.25);
        const turned = places[i].heading - places[i - 1].heading;
        expect(Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned)))).toBeLessThan(0.08);
        expect(places[i].y).toBeGreaterThan(snow(places[i].x, places[i].z) - 0.05);
      }
      const last = places[places.length - 1];
      expect(last.over).toBe(true);
      expect(apart(last, on.exit)).toBeLessThan(0.05);
      expect(last.y).toBeCloseTo(snow(last.x, last.z), 2);
      expect(last.speed).toBeLessThan(0.5);
      expect(last.seat).toMatchObject({ kind: 'stand', carrier: -1 });
    });

  it('waits for the next chair, then hangs from it all the way', () => {
    const line = lift('chair_lift');
    const { on, places } = ride(line);
    expect(on.waiting(137.3)).toBe(true);
    const up = places.filter((p) => p.seat.kind === 'chair');
    expect(up[0].t - 137.3).toBeLessThan(line.interval + 1.3);
    for (const p of up.slice(60)) {
      expect(on.aloft(p.t)).toBe(true);
      expect(apart(p, line.carrier(p.seat.carrier, p.t))).toBeCloseTo(Math.hypot(CHAIR_FEET_M, 0.26), 3);
    }
    // The bar comes down on the way and is up again at the top.
    expect(Math.max(...up.map((p) => p.seat.bar))).toBeCloseTo(1, 2);
    expect(up[up.length - 1].seat.bar).toBe(0);
  });

  it('stands a cabin’s rider on its floor, and tows a bar’s over the snow', () => {
    const gondola = lift('gondola');
    const inside = ride(gondola).places.filter((p) => p.seat.kind === 'cabin');
    const [p] = inside.slice(inside.length >> 1);
    expect(gondola.carrier(p.seat.carrier, p.t).y - p.y).toBeCloseTo(CABIN_FLOOR_M, 1);
    const towed = ride(lift('t-bar')).places.filter((q) => q.seat.kind === 'tow');
    for (const q of towed) expect(q.y).toBeCloseTo(snow(q.x, q.z), 3);
  });

  it('says the same of a moment whenever it is asked', () => {
    const on = new LiftRide(lift('chair_lift'), 0, ground, 20);
    const first = on.at(60);
    on.at(90);
    expect(on.at(60)).toEqual(first);
  });
});
