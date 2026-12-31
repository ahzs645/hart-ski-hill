import { describe, expect, it } from 'vitest';
import { BareCrowns, SHOWN } from './bareCrowns';

const tree = (x: number, change = {}) => ({ x, z: 0, crownM: 1.5, topY: 502, share: 0.6, ...change });

describe('trees whose snow has come off', () => {
  it('are told once, and again only when more is bare', () => {
    const bare = new BareCrowns();
    expect(bare.changed(0, 0, 0)).toBeNull();
    bare.shake(tree(3), 1);
    expect(bare.changed(0, 0, 1)).toMatchObject([{ x: 3, topY: 502, share: 0.6 }]);
    expect(bare.changed(0, 0, 2)).toBeNull();
    bare.shake(tree(3, { share: 0.4 }), 2);
    expect(bare.count).toBe(1);
    // Run into after it was brushed: both the higher and the barer hold.
    bare.shake(tree(3, { topY: 512, share: 0.5 }), 3);
    expect(bare.changed(0, 0, 3)).toMatchObject([{ topY: 512, share: 0.6 }]);
  });

  it('are as they were at the time a replay shows', () => {
    const bare = new BareCrowns();
    bare.shake(tree(3), 5);
    bare.shake(tree(6), 9);
    expect(bare.changed(0, 0, 10)).toHaveLength(2);
    expect(bare.changed(0, 0, 6)).toHaveLength(1);
    expect(bare.changed(0, 0, 1)).toEqual([]);
  });

  it('are the nearest where there are more than a picture takes, and none once cleared', () => {
    const bare = new BareCrowns();
    for (let i = 0; i < 80; i++) bare.shake(tree(i * 2), i);
    const shown = bare.changed(100, 0, 99)!;
    expect(shown).toHaveLength(SHOWN);
    expect(Math.max(...shown.map((c) => Math.abs(c.x - 100)))).toBeLessThanOrEqual(34);
    bare.clear();
    expect(bare.changed(100, 0, 99)).toEqual([]);
  });
});
