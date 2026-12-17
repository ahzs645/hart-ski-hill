import { describe, expect, it } from 'vitest';
import { LiftLine, type LiftInput, type LiftSite } from './liftLine';

const level: LiftSite = { groundAt: () => 100 };
/** Climbs north (towards -z) at `grade`. */
const slope = (grade: number): LiftSite => ({ groundAt: (_x, z) => 100 - z * grade });
const north = (lengthM: number) => [{ x: 0, z: 0 }, { x: 0, z: -lengthM }];
const chair = (over: Partial<LiftInput> = {}): LiftInput => ({ id: 'c', name: 'Chair', aerialway: 'chair_lift', line: north(1200), ...over });
const gondola = (over: Partial<LiftInput> = {}): LiftInput => ({ ...chair(over), aerialway: 'gondola' });
const bar = (over: Partial<LiftInput> = {}): LiftInput => ({ ...chair({ line: north(180), ...over }), aerialway: 'drag_lift' });

const spans = ({ bottom, towers, top }: LiftLine) => {
  const at = [bottom.mouth, ...towers.map((t) => t.s), top.mouth];
  return at.slice(1).map((s, i) => s - at[i]);
};
/** The least air between the rope and the snow, away from the stations. */
const leastAir = (lift: LiftLine, off: number) => {
  let least = Infinity;
  for (let s = lift.bottom.mouth + off; s <= lift.top.mouth - off; s += 1) least = Math.min(least, lift.ropeAt(s).y - lift.groundAt(s));
  return least;
};

describe('how a lift runs', () => {
  it('spaces its chairs by its speed, seats and people an hour', () => {
    // 1200 m at 5 m/s and 2400 people an hour on four seats: one chair every 6 seconds, 30 m of rope.
    const lift = new LiftLine(chair({ rideMinutes: 4, perHour: 2400, seats: 4 }), level);
    expect(lift.speed).toBeCloseTo(5, 5);
    expect(lift.interval).toBeGreaterThan(5.8);
    expect(lift.interval).toBeLessThan(6.2);
    expect(lift.detachable).toBe(true);
  });

  it('takes the usual lift of its kind where nothing is known', () => {
    expect(new LiftLine(chair({ line: north(400) }), level)).toMatchObject({ kind: 'chair', seats: 4, speed: 2.3, detachable: false });
    expect(new LiftLine(chair(), level)).toMatchObject({ speed: 5, detachable: true });
    expect(new LiftLine(gondola(), level)).toMatchObject({ kind: 'gondola', seats: 8, detachable: true });
    expect(new LiftLine(bar(), level)).toMatchObject({ kind: 'drag', seats: 2, speed: 2.5, detachable: false });
    expect(new LiftLine({ ...chair({ line: north(160) }), aerialway: 'magic_carpet' }, level)).toMatchObject({ kind: 'carpet', carriers: 0, covered: true });
  });
});

describe('towers', () => {
  it('stand 40 to 90 m apart under a chair lift and up to 120 m under a gondola, nearer at the ends', () => {
    for (const site of [level, slope(0.35)]) {
      const inner = (lift: LiftLine) => spans(lift).slice(1, -1);
      const chairs = new LiftLine(chair(), site);
      expect(Math.min(...inner(chairs))).toBeGreaterThanOrEqual(35);
      expect(Math.max(...spans(chairs))).toBeLessThanOrEqual(90);
      expect(spans(chairs)[0]).toBeLessThan(45);
      const cabins = new LiftLine(gondola(), site);
      expect(Math.max(...spans(cabins))).toBeLessThanOrEqual(120);
      expect(cabins.towers.length).toBeLessThan(chairs.towers.length);
    }
  });

  it('keep the rope clear of the snow on any ground', () => {
    const rough: LiftSite = { groundAt: (x, z) => 100 - z * 0.3 + 9 * Math.sin(z / 47) + 4 * Math.sin(z / 19) + x * 0.02 };
    expect(leastAir(new LiftLine(chair(), rough), 35)).toBeGreaterThan(7.9);
    expect(leastAir(new LiftLine(gondola(), rough), 60)).toBeGreaterThan(11.4);
    expect(leastAir(new LiftLine(bar(), rough), 15)).toBeGreaterThan(4.8);
  });

  it('draw together over a brow', () => {
    // Flat, then a brow 24 m high at 600 m, then flat.
    const brow: LiftSite = { groundAt: (_x, z) => 100 + 24 * Math.exp(-(((-z - 600) / 60) ** 2)) };
    const lift = new LiftLine(chair(), brow);
    const least = (of: LiftLine) => Math.min(...spans(of).slice(1, -1));
    expect(least(lift)).toBeLessThan(least(new LiftLine(chair(), level)) - 15);
    const closest = spans(lift).indexOf(least(lift));
    expect(Math.abs(lift.towers[closest].s - 600)).toBeLessThan(60);
  });

  it('keep off a run while there is room beside it', () => {
    const onRun = (_x: number, z: number) => (-z > 300 && -z < 345) || (-z > 700 && -z < 730);
    const { towers } = new LiftLine(chair(), { ...level, onRun });
    expect(towers.some((t) => onRun(t.x, t.z))).toBe(false);
  });
});

describe('the rope', () => {
  const lift = new LiftLine(chair(), slope(0.3));
  it('passes over every tower at its height and hangs between them', () => {
    for (const t of lift.towers) expect(lift.ropeAt(t.s).y).toBeCloseTo(t.rope, 6);
    const [a, b] = lift.towers;
    expect(lift.ropeAt((a.s + b.s) / 2).y).toBeLessThan((a.rope + b.rope) / 2 - 0.3);
  });

  it('leaves level stations', () => {
    expect(lift.ropeAt(lift.bottom.wheel + 1).y).toBeCloseTo(lift.bottom.rope, 6);
    expect(lift.ropeAt(lift.top.wheel - 1).slope).toBeCloseTo(0, 6);
  });
});

describe('where the chairs are', () => {
  const lifts = [
    new LiftLine(chair(), slope(0.3)), new LiftLine(chair({ line: north(400) }), slope(0.2)),
    new LiftLine(gondola({ perHour: 2000 }), slope(0.3)), new LiftLine(bar(), slope(0.2)),
  ];

  it('is only a matter of the clock', () => {
    for (const lift of lifts) {
      const before = { ...lift.carrier(3, 1234.5) };
      lift.carrier(3, 99);
      expect(lift.carrier(3, 1234.5)).toEqual(before);
      const round = lift.carrier(3, 1234.5 + lift.loopSeconds);
      expect(round.x).toBeCloseTo(before.x, 3);
      expect(round.y).toBeCloseTo(before.y, 3);
    }
  });

  it('moves without a jump all the way round, up on the right and down on the left', () => {
    for (const lift of lifts) {
      let last = { ...lift.carrier(0, 0) };
      const sides = new Set<string>();
      for (let t = 0.1; t <= lift.loopSeconds + 0.05; t += 0.1) {
        const c = lift.carrier(0, t);
        const moved = Math.hypot(c.x - last.x, c.y - last.y, c.z - last.z);
        expect(moved).toBeLessThan(lift.speed * 0.1 * 1.05 + 0.01);
        const turned = Math.atan2(Math.sin(c.heading - last.heading), Math.cos(c.heading - last.heading));
        expect(Math.abs(turned)).toBeLessThan(0.25);
        // Facing north, the right is east.
        if (c.z < -50 && c.z > lift.at(lift.lengthM).z + 50) {
          expect(c.up ? c.x : -c.x).toBeCloseTo(lift.half, 5);
          expect(Math.cos(c.heading - (c.up ? Math.PI : 0))).toBeCloseTo(1, 6);
          sides.add(c.up ? 'up' : 'down');
        }
        last = { ...c };
      }
      expect(sides.size).toBe(2);
    }
  });

  it('slows a chair that lets go of the rope, and keeps the spacing on the line', () => {
    const [fast, fixed] = lifts;
    const speeds = (lift: LiftLine) => Array.from({ length: 400 }, (_, i) => lift.carrier(0, (i / 400) * lift.loopSeconds).speed);
    expect(Math.min(...speeds(fast))).toBeCloseTo(1, 5);
    expect(Math.max(...speeds(fast))).toBeCloseTo(fast.speed, 5);
    expect(new Set(speeds(fixed).map((v) => v.toFixed(6))).size).toBe(1);
    const onLine = Array.from({ length: fast.carriers }, (_, i) => fast.carrier(i, 50).gone).filter((g) => g > 40 && g < 1100).sort((a, b) => a - b);
    for (let i = 1; i < onLine.length; i++) expect(onLine[i] - onLine[i - 1]).toBeCloseTo(fast.speed * fast.interval, 1);
  });

  it('says which chair comes next, and when', () => {
    for (const lift of lifts) {
      for (const clock of [0, 3.3, 481.7]) {
        const { carrier, arrives } = lift.next(clock);
        expect(arrives).toBeGreaterThanOrEqual(clock);
        expect(arrives - clock).toBeLessThanOrEqual(lift.interval);
        expect(lift.carrier(carrier, arrives + 1e-4).gone).toBeCloseTo(lift.getOn, 1);
      }
    }
  });
});

describe('a station with an outline', () => {
  it('puts the wheel and the mouth inside it', () => {
    // Four metres past the line's end, fifteen along it.
    const bottom = [{ x: -3.5, z: 4 }, { x: 3.5, z: 4 }, { x: 3.5, z: -15 }, { x: -3.5, z: -15 }];
    const lift = new LiftLine(chair({ stations: { bottom } }), level);
    expect(lift.bottom.wheel).toBeCloseTo(-0.1, 5);
    expect(lift.bottom.mouth).toBeCloseTo(15, 5);
    expect(lift.bottom.outline).toBe(bottom);
    // A hall that lies wholly behind the line's end: the cabins start from inside it.
    const behind = [{ x: -8, z: 26 }, { x: 8, z: 26 }, { x: 8, z: 0 }, { x: -8, z: 0 }];
    const cabins = new LiftLine(gondola({ stations: { bottom: behind } }), level);
    expect(cabins.bottom.wheel).toBeLessThan(-20);
    expect(cabins.bottom.mouth).toBeCloseTo(0, 5);
    expect(cabins.carrier(0, 0).z).toBeGreaterThan(20);
  });
});
