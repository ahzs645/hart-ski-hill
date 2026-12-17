import { describe, expect, it } from 'vitest';
import { stickToInput } from './controls';
import type { Gear } from './rider';
import { jumpCharge, Riding, type RideEvent, type RideGround, type RideInput, type RideTuning } from './riding';

const TUNING: RideTuning = { gravityScale: 1, dragScale: 1, turnScale: 1, boostStrength: 1, falls: true };
const IDLE: RideInput = { steer: 0, tuck: false, brake: false, boost: false, grab: false };

/** A plane falling to the south (+z), unless told otherwise. */
function slope(steep: number, change: Partial<RideGround> & { firm?: number } = {}): RideGround {
  const { firm = 0.1, ...rest } = change;
  return {
    heightAt: (_x, z) => 500 - z * steep,
    slopeAt: () => ({ slopeX: 0, slopeZ: -steep }),
    surfaceAt: () => ({ groomed: 1, firm }),
    clamp: (p) => p,
    treeAt: () => null,
    rails: [],
    ...rest,
  };
}

/** Ground from a height profile down the line of travel. */
function profile(height: (z: number) => number): RideGround {
  return slope(0, {
    heightAt: (_x, z) => height(z),
    slopeAt: (_x, z) => ({ slopeX: 0, slopeZ: (height(z + 0.6) - height(z - 0.6)) / 1.2 }),
  });
}

function rider(gear: Gear, ground: RideGround, speed = 0, tuning: Partial<RideTuning> = {}): Riding {
  const ride = new Riding(ground, { ...TUNING, ...tuning });
  ride.gear = gear;
  ride.place(0, 0, 0);
  ride.speed = speed;
  ride.vy = ground.slopeAt(0, 0).slopeZ * speed;
  return ride;
}

function go(ride: Riding, seconds: number, input: Partial<RideInput> = {}, each?: () => void): RideEvent[] {
  const events: RideEvent[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) {
    events.push(...ride.step(1 / 60, { ...IDLE, ...input }, { wing: false, suit: false }));
    each?.();
  }
  return events;
}

const types = (events: RideEvent[]) => events.map((e) => e.type);

function stopping(gear: Gear, input: Partial<RideInput>, from = 12): number {
  const ride = rider(gear, slope(0.12), from);
  for (let i = 0; i < 1800 && ride.speed > 0.3; i++) ride.step(1 / 60, { ...IDLE, brake: true, ...input }, { wing: false, suit: false });
  expect(ride.speed).toBeLessThanOrEqual(0.3);
  return Math.hypot(ride.pos.x, ride.pos.z);
}

describe('riding', () => {
  it.each<Gear>(['board', 'skis'])('runs faster on steeper ground and in a tuck (%s)', (gear) => {
    const after = (steep: number, tuck = false) => {
      const ride = rider(gear, slope(steep), 3);
      go(ride, 12, { tuck });
      return ride.speed;
    };
    expect(after(0.25)).toBeGreaterThan(after(0.12) * 1.3);
    expect(after(0.12, true)).toBeGreaterThan(after(0.12) * 1.1);
  });

  it('turns right on the right key, and holds a bigger radius the faster it goes', () => {
    const radius = (v: number) => {
      const ride = rider('skis', slope(0), v);
      go(ride, 0.4, { steer: 1 });
      const h = ride.heading;
      const speed = ride.speed;
      go(ride, 0.3, { steer: 1 });
      expect(ride.heading).toBeLessThan(h);
      return (speed * 0.3) / (h - ride.heading);
    };
    expect(radius(16)).toBeGreaterThan(radius(6) * 2);
    const ride = rider('board', slope(0), 8);
    go(ride, 1, { steer: 1 });
    expect(ride.pos.x).toBeLessThan(-1);
  });

  it('measures sideways slip in a turn even with the brake off', () => {
    const turn = (steer: number) => {
      const ride = rider('skis', slope(0.2, { firm: 0.95 }), 14);
      expect(ride.sideSlip).toBe(0);
      go(ride, 0.5, { steer });
      expect(ride.slide).toBe(0);
      expect(ride.sideSlip).toBeGreaterThan(0.05);
      return ride.sideSlip;
    };
    expect(turn(1)).toBeCloseTo(turn(-1));
  });

  it('measures motion across the skis in either direction, including a braking slide', () => {
    const ride = rider('skis', slope(0));
    expect(ride.sideSlip).toBe(0);
    ride.vz = -8;
    expect(ride.sideSlip).toBe(0);
    ride.vx = 6;
    expect(ride.sideSlip).toBeCloseTo(0.6);
    ride.vx = 0;
    ride.slide = 1;
    expect(ride.sideSlip).toBeGreaterThan(0.9);
  });

  it('skis change edge quicker than a board', () => {
    const edge = (gear: Gear) => {
      const ride = rider(gear, slope(0.1), 8);
      go(ride, 0.1, { steer: 1 });
      return ride.edge;
    };
    expect(edge('skis')).toBeGreaterThan(edge('board') * 1.4);
  });

  it('brakes a board by sliding sideways, on the heels unless steered onto the toes', () => {
    const ride = rider('board', slope(0.1), 10);
    go(ride, 0.5, { brake: true });
    expect(ride.slide).toBeGreaterThan(0.7);
    expect(ride.onHeel).toBe(true);
    expect(ride.plough).toBe(0);
    const toes = rider('board', slope(0.1), 10);
    go(toes, 0.5, { brake: true, steer: 1 });
    expect(toes.slide).toBeLessThan(-0.7);
    expect(toes.onHeel).toBe(false);
  });

  it('brakes skis with a snowplough, and across the hill in less room', () => {
    const ride = rider('skis', slope(0.1), 10);
    go(ride, 0.5, { brake: true });
    expect(ride.plough).toBeGreaterThan(0.9);
    expect(ride.slide).toBe(0);
    const plough = stopping('skis', {});
    const hockey = stopping('skis', { steer: 1 });
    expect(hockey).toBeLessThan(plough * 0.8);
    expect(plough).toBeLessThan(60);
    expect(stopping('board', {})).toBeLessThan(plough);
  });

  it.each<Gear>(['board', 'skis'])('stays stopped on a slope while braking, and gets going again after (%s)', (gear) => {
    const ride = rider(gear, slope(0.25), 8);
    ride.heading = 0.6;
    go(ride, 6, { brake: true });
    expect(ride.speed).toBeLessThan(0.1);
    go(ride, 3);
    expect(ride.speed).toBeGreaterThan(2);
  });

  it('takes longer to stop on hard snow', () => {
    const room = (firm: number) => {
      const ride = rider('board', slope(0.1, { firm }), 12);
      let z = 0;
      go(ride, 8, { brake: true }, () => (z = ride.pos.z));
      return z;
    };
    expect(room(0.95)).toBeGreaterThan(room(0.1) * 1.2);
  });

  it('turns into switch on the snow and back', () => {
    const ride = rider('board', slope(0.1), 6);
    expect(types(go(ride, 0.6, { grab: true }))).toContain('pivot');
    expect(ride.backwards).toBe(true);
    go(ride, 0.3);
    go(ride, 0.6, { grab: true });
    expect(ride.backwards).toBe(false);
  });

  it('pushes along the flat: poles on skis, a foot on the board', () => {
    const reach = (gear: Gear) => {
      const ride = rider(gear, slope(0));
      expect(types(go(ride, 6, { tuck: true }))).toContain('push');
      return ride.speed;
    };
    expect(reach('board')).toBeGreaterThan(1.2);
    expect(reach('skis')).toBeGreaterThan(reach('board') * 1.3);
  });

  it('keeps to an even slope, leaves the snow over a crest', () => {
    expect(types(go(rider('skis', slope(0.3), 15), 5, {}))).not.toContain('takeoff');
    const crest = profile((z) => (z < 10 ? 100 + z * 0.12 : 101.2 - (z - 10) * 0.3));
    expect(types(go(rider('skis', crest, 14), 4))).toContain('takeoff');
    expect(types(go(rider('skis', crest, 7), 4))).not.toContain('takeoff');
  });

  const spin = (steerFor: number, tuning: Partial<RideTuning> = {}) => {
    const ride = rider('board', slope(0.2), 10, tuning);
    ride.jump(7);
    const events = [...go(ride, steerFor, { steer: 1 }), ...go(ride, 3)];
    return { ride, events, land: events.find((e) => e.type === 'land') };
  };

  it('spins in the air and lands a half turn in switch', () => {
    const { ride, land } = spin(0.6);
    expect(land).toMatchObject({ spinDeg: 180, switched: true });
    expect(ride.backwards).toBe(true);
  });

  it('falls when it lands sideways, gets up again, and can be told not to', () => {
    // Still turning when the snow comes, from jumps of every height.
    const sideways = (falls: boolean) => {
      for (let up = 2; up < 5; up += 0.2) {
        const ride = rider('skis', slope(0.2), 10, { falls });
        ride.jump(up);
        const events: RideEvent[] = [];
        while (!ride.grounded) {
          const turned = Math.abs(ride.spin) % Math.PI;
          events.push(...ride.step(1 / 60, { ...IDLE, steer: 1 }, { wing: false, suit: false }));
          if (ride.grounded && turned > 1.1 && turned < 2) return { ride, events };
        }
      }
      throw new Error('no jump landed sideways');
    };
    const { ride, events } = sideways(true);
    expect(events).toContainEqual({ type: 'fall', cause: 'landing' });
    expect(types(go(ride, 5))).toContain('up');
    expect(ride.down).toBe(0);
    expect(types(sideways(false).events)).not.toContain('fall');
  });

  it('catches an edge on a board thrown from a skid to the other edge, on hard snow at speed', () => {
    const thrown = (gear: Gear, firm: number, v: number) => {
      const ride = rider(gear, slope(0.2, { firm }), v);
      return [...go(ride, 1, { steer: 1 }), ...go(ride, 1.5, { steer: -1 })];
    };
    expect(thrown('board', 0.75, 20)).toContainEqual({ type: 'fall', cause: 'edge' });
    expect(types(thrown('board', 0.1, 24))).not.toContain('fall');
    expect(types(thrown('board', 0.95, 12))).not.toContain('fall');
    expect(types(thrown('skis', 0.95, 24))).not.toContain('fall');
  });

  it.each<Gear>(['board', 'skis'])('never falls from ordinary turning on an ordinary slope (%s)', (gear) => {
    for (const firm of [0.1, 0.95]) {
      const ride = rider(gear, slope(0.22, { firm }), 5);
      for (let k = 0; k < 24; k++) {
        expect(types(go(ride, 0.3 + (k % 4) * 0.4, { steer: k % 2 ? 1 : -1, tuck: k % 5 === 0 }))).not.toContain('fall');
      }
    }
  });

  it('hits a tree hard enough to fall only at speed', () => {
    const tree = { treeAt: (x: number, z: number) => (Math.hypot(x, z - 12) < 1 ? { x: 0.1, z: 12, reach: 1, heightM: 12, bare: false } : null) };
    expect(go(rider('skis', slope(0, tree), 12), 2)).toContainEqual({ type: 'fall', cause: 'tree' });
    expect(types(go(rider('skis', slope(0, tree), 5), 4))).not.toContain('fall');
  });

  it('bites into the snow after the body goes over, later in powder than on a hard run', () => {
    const bitten = (groomed: number) => {
      const ride = rider('skis', slope(0.15, { surfaceAt: () => ({ groomed, firm: groomed }) }), 14);
      let t = 0;
      while (ride.bite < 0.8 && t < 2) {
        go(ride, 1 / 60, { steer: 1 });
        t += 1 / 60;
      }
      return t;
    };
    expect(bitten(1)).toBeLessThan(0.3);
    expect(bitten(0)).toBeGreaterThan(bitten(1) + 0.15);
  });

  it.each<Gear>(['board', 'skis'])('turns tighter with the edges driven over inside a turn, and still brakes if held (%s)', (gear) => {
    const turn = (brake: boolean, seconds: number) => {
      const ride = rider(gear, slope(0), 16);
      go(ride, 0.5, { steer: 1 });
      const from = ride.heading;
      go(ride, seconds, { steer: 1, brake });
      return { turned: from - ride.heading, ride };
    };
    const driven = turn(true, 0.9);
    expect(driven.ride.deep).toBeGreaterThan(0.9);
    expect(driven.ride.slide).toBe(0);
    expect(driven.turned).toBeGreaterThan(turn(false, 0.9).turned * 1.15);
    // Held on past the turn it is a stop.
    expect(turn(true, 4).ride.speed).toBeLessThan(2);
  });

  it('touches a pole at each change of edge on skis, on the side of the new turn, and none on a board', () => {
    const poles = (gear: Gear) => {
      const ride = rider(gear, slope(0.12), 9);
      const events: RideEvent[] = [];
      for (let k = 0; k < 6; k++) events.push(...go(ride, 0.8, { steer: k % 2 ? -0.8 : 0.8 }));
      return events.flatMap((e) => (e.type === 'pole' ? [e.side] : []));
    };
    expect(poles('skis')).toEqual([-1, 1, -1, 1, -1]);
    expect(poles('board')).toEqual([]);
  });

  it('charges quickly, tops out at 650 ms and extends the legs before takeoff', () => {
    expect(jumpCharge(0)).toBe(0);
    expect(jumpCharge(0.325)).toBeCloseTo(0.75);
    expect(jumpCharge(0.65)).toBe(1);
    expect(jumpCharge(4)).toBe(1);
    const ride = rider('skis', slope(0), 8);
    expect(ride.pushOff(1)).toBe(true);
    go(ride, 0.1);
    expect(ride.grounded).toBe(true);
    expect(ride.pushOff(1)).toBe(false);
    expect(types(go(ride, 0.1))).toEqual(['takeoff']);
    expect(ride.pushOff(1)).toBe(false);
    expect(types(go(ride, 1))).toEqual(['land']);
    ride.pushOff(1);
    ride.place(0, 0, 0);
    expect(types(go(ride, 1))).not.toContain('takeoff');
  });

  it.each([30, 60, 120])('gives a hop, a higher jump and extra pop on a board at %i fps', (fps) => {
    const apex = (gear: Gear, charge: number) => {
      const ride = rider(gear, slope(0), 9);
      ride.pushOff(charge);
      let high = 0;
      for (let frame = 0; frame < fps; frame++) {
        ride.step(1 / fps, IDLE, { wing: false, suit: false });
        high = Math.max(high, ride.y - 500);
      }
      return high;
    };
    expect(apex('skis', 0)).toBeCloseTo(0.11, 1);
    expect(apex('skis', 1)).toBeCloseTo(0.55, 1);
    expect(apex('board', 1)).toBeCloseTo(0.79, 1);
  });

  it('pushes away from a slope while carrying the downhill momentum', () => {
    const ride = rider('skis', slope(0.4), 12);
    const rolling = rider('skis', slope(0.4), 12);
    ride.pushOff(1);
    go(ride, 0.15);
    go(rolling, 0.15);
    expect(ride.vz).toBeGreaterThan(rolling.vz + 1);
    expect(ride.vy).toBeLessThan(0);
    expect(ride.vy + 0.4 * ride.vz).toBeGreaterThan(3);
  });

  it('knows the lip of a jump before it, and not a roll or the flat', () => {
    const lip = (height: (z: number) => number, speed: number) => {
      const ride = rider('skis', profile(height), speed);
      let at = -1;
      for (let i = 0; i < 240 && at < 0 && ride.grounded; i++) {
        go(ride, 1 / 60);
        if (ride.atLip) at = ride.pos.z;
      }
      return at;
    };
    const kicker = (z: number) => (z < 20 ? Math.max(0, z - 12) * 0.3 : 0);
    const at = lip(kicker, 12);
    expect(at).toBeGreaterThan(17);
    expect(at).toBeLessThan(20);
    expect(lip(() => 0, 12)).toBe(-1);
    expect(lip((z) => Math.cos(z / 12) * 1.2, 8)).toBe(-1);
  });

  it('loses more speed the harder it lands', () => {
    const landing = (up: number) => {
      const ride = rider('skis', slope(0), 12);
      ride.jump(up);
      for (let i = 0; i < 200; i++) {
        const before = ride.speed;
        const land = go(ride, 1 / 60).find((e) => e.type === 'land');
        if (land?.type === 'land') return { impact: land.impact, lost: before - ride.speed };
      }
      throw new Error('It never landed');
    };
    const small = landing(2);
    const big = landing(7);
    expect(small.impact).toBeCloseTo(2, 0);
    expect(big.impact).toBeCloseTo(7, 0);
    expect(big.lost).toBeGreaterThan(small.lost + 0.5);
  });

  it('is slowed by branches it brushes, and works its way round a trunk it stops against', () => {
    const at = { x: 0, z: 12, reach: 0.6, heightM: 12, bare: false };
    const near = (x: number, z: number, margin = 0) => (Math.hypot(x - at.x, z - at.z) < at.reach + margin ? at : null);
    const past = rider('skis', slope(0, { treeAt: near }), 8);
    past.pos.x = 1.1;
    const brushes = go(past, 3).filter((e) => e.type === 'brush');
    expect(brushes.length).toBeGreaterThan(0);
    // Going towards +z with the tree to the smaller x: it is on the right.
    expect(brushes[0]).toMatchObject({ side: 1 });
    const free = rider('skis', slope(0), 8);
    go(free, 3);
    expect(past.speed).toBeLessThan(free.speed);

    const stuck = rider('skis', slope(0.2, { treeAt: near }), 1);
    stuck.pos = { x: 0.02, z: 11.3 };
    go(stuck, 8);
    expect(stuck.pos.z).toBeGreaterThan(14);
  });

  it('rides a rail from a jump, turned across it or not, and comes off its end', () => {
    const rail = { a: { x: 0, y: 499.5, z: 5 }, b: { x: 0, y: 498.9, z: 11 } };
    const ride = rider('board', slope(0.1, { rails: [rail], heightAt: (_x, z) => 499 - z * 0.1 }), 7);
    ride.y = 499;
    const before: RideEvent[] = [];
    for (let i = 0; i < 200 && ride.pos.z < 2; i++) before.push(...ride.step(1 / 60, IDLE, { wing: false, suit: false }));
    ride.jump(4.4);
    const events = go(ride, 0.75, {});
    expect(types(events)).toContain('rail');
    expect(Math.abs(ride.spin)).toBeLessThan(0.1);
    const rest = go(ride, 0.3, { steer: 1 });
    rest.push(...go(ride, 3));
    const end = [...events, ...rest].find((e) => e.type === 'rail-end');
    expect(end?.type === 'rail-end' && end.metres).toBeGreaterThan(2);
    expect(types([...events, ...rest])).not.toContain('fall');
  });
});

describe('thumb stick', () => {
  it('is still near the middle, full at the rim, and tucks up, brakes down', () => {
    expect(stickToInput(5, 4)).toEqual({ steer: 0, tuck: false, brake: false });
    expect(stickToInput(-90, 0).steer).toBe(-1);
    expect(stickToInput(29, 0).steer).toBeGreaterThan(0.2);
    expect(stickToInput(29, 0).steer).toBeLessThan(0.5);
    expect(stickToInput(0, -50)).toMatchObject({ tuck: true, brake: false });
    expect(stickToInput(0, 50)).toMatchObject({ tuck: false, brake: true });
  });
});
