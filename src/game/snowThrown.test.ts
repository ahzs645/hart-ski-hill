import { describe, expect, it } from 'vitest';
import { SnowThrown, type Throwing } from './snowThrown';
import { SprayPuffs, SPRAY_PUFFS, type SnowKind } from './world/sprayPuffs';

/** Riding along +z at 15 m/s: right is -x. */
const riding: Throwing = {
  x: 0, y: 100, z: 0, heading: 0, vx: 0, vz: 15, speed: 15, bite: 0, deep: 0, across: 0, plough: 0, powder: 0, halfM: 0.8,
};
type Bit = { x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; kind: SnowKind };

function thrown(act: (t: SnowThrown) => void): Bit[] {
  const bits: Bit[] = [];
  act(new SnowThrown((x, y, z, vx, vy, vz, size, kind = 'mist') => bits.push({ x, y, z, vx, vy, vz, size, kind })));
  return bits;
}
const second = (over: Partial<Throwing>) => thrown((t) => { for (let i = 0; i < 60; i++) t.ride(1 / 60, { ...riding, ...over }); });
const mean = (bits: Bit[], of: (b: Bit) => number) => bits.reduce((sum, b) => sum + of(b), 0) / bits.length;

describe('snow the rider throws', () => {
  it('leaves the outside of the turn', () => {
    expect(mean(second({ bite: 1 }), (b) => b.vx)).toBeGreaterThan(1);
    expect(mean(second({ bite: -1 }), (b) => b.vx)).toBeLessThan(-1);
  });

  it('is more, and taller, the harder the edges are driven', () => {
    const easy = second({ bite: 0.5 });
    const hard = second({ bite: 1, deep: 1 });
    expect(hard.length).toBeGreaterThan(easy.length * 1.5);
    expect(mean(hard, (b) => b.vy)).toBeGreaterThan(mean(easy, (b) => b.vy));
  });

  it('is a wall off powder and a low fan off a groomed run', () => {
    const groomed = second({ bite: 1 });
    const powder = second({ bite: 1, powder: 1 });
    const mist = (bits: Bit[]) => bits.filter((b) => b.kind === 'mist').length;
    expect(mist(powder)).toBeGreaterThan(mist(groomed) * 1.3);
    expect(mean(powder, (b) => b.vy)).toBeGreaterThan(mean(groomed, (b) => b.vy));
  });

  it('is pushed ahead by a slide, hardly there running flat, and none when stopped', () => {
    expect(mean(second({ across: 1 }), (b) => b.vz)).toBeGreaterThan(9);
    expect(second({}).length).toBeLessThan(second({ bite: 1 }).length / 8);
    expect(second({ speed: 1, vz: 1 })).toHaveLength(0);
  });

  it('lands in a ring that goes with the blow', () => {
    const hop = thrown((t) => t.land(2, riding));
    const drop = thrown((t) => t.land(8, riding));
    expect(drop.length).toBeGreaterThan(hop.length * 3);
    expect(drop.some((b) => b.vx > 1) && drop.some((b) => b.vx < -1)).toBe(true);
  });

  it('falls from a branch on the side it was brushed', () => {
    expect(thrown((t) => t.bough(1, 1, riding)).every((b) => b.x < 0)).toBe(true);
    expect(thrown((t) => t.bough(-1, 1, riding)).every((b) => b.x > 0)).toBe(true);
  });

  it('never outruns the puffs there are in a hard powder turn', () => {
    const puffs = new SprayPuffs();
    const t = new SnowThrown((...bit) => puffs.emit(...bit));
    for (let i = 0; i < 240; i++) {
      t.ride(1 / 60, { ...riding, speed: 25, vz: 25, bite: 1, deep: 1, powder: 1 });
      t.glitter(1 / 60, riding, 0);
      puffs.step(1 / 60);
    }
    expect(puffs.live().length / 5).toBeLessThan(SPRAY_PUFFS * 0.95);
  });
});

describe('how thrown snow flies', () => {
  it('stops the fine part in the air and lets the grains fly on', () => {
    const at = (kind: SnowKind) => {
      const puffs = new SprayPuffs();
      puffs.emit(0, 100, 0, 8, 3, 0, 0.3, kind);
      for (let i = 0; i < 24; i++) puffs.step(1 / 60);
      return puffs.position;
    };
    expect(at('mist')[0]).toBeLessThan(at('grain')[0] * 0.75);
    expect(at('mist')[1]).toBeGreaterThan(100);
  });

  it('thins between the eye and the rider, and nowhere else', () => {
    const shows = (x: number) => {
      const puffs = new SprayPuffs();
      puffs.emit(x, 100, 3, 0, 0, 0, 0.3);
      puffs.step(0.1, { eye: { x: 0, y: 100, z: 0 }, to: { x: 0, y: 100, z: 6 } });
      return puffs.look[1];
    };
    expect(shows(0)).toBeLessThan(shows(3) * 0.3);
  });

  it('is carried by the wind', () => {
    const puffs = new SprayPuffs();
    puffs.emit(0, 100, 0, 0, 0, 0, 0.3);
    for (let i = 0; i < 40; i++) puffs.step(1 / 60, undefined, { x: 3, z: 0 });
    expect(puffs.position[0]).toBeGreaterThan(0.5);
  });
});
