import { describe, expect, it } from 'vitest';
import { stickToInput } from './controls';
import type { Gear } from './rider';
import { Riding, type RideEvent, type RideGround, type RideInput, type RideTuning } from './riding';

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
    const tree = { treeAt: (x: number, z: number) => (Math.hypot(x, z - 12) < 1 ? { x: 0.1, z: 12, reach: 1 } : null) };
    expect(go(rider('skis', slope(0, tree), 12), 2)).toContainEqual({ type: 'fall', cause: 'tree' });
    expect(types(go(rider('skis', slope(0, tree), 5), 4))).not.toContain('fall');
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
