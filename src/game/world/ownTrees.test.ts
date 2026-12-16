import { describe, expect, it } from 'vitest';
import { treeKind } from './forest';
import { ownTrees } from './ownTrees';

describe('ownTrees', () => {
  it('builds each tree standing on the ground, with a far cheaper one for the distance', () => {
    for (const { id, geometry, farGeometry } of ownTrees()) {
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      expect(min.y, id).toBeGreaterThan(-0.35);
      expect(max.y, id).toBeGreaterThan(5);
      const position = geometry.getAttribute('position');
      expect([...position.array].every(Number.isFinite), id).toBe(true);
      expect(geometry.getAttribute('aSnow').count).toBe(position.count);
      expect(farGeometry.getAttribute('position').count, id).toBeLessThan(position.count / 2);
      // Tens of thousands are drawn far off.
      expect(farGeometry.getAttribute('position').count / 3, id).toBeLessThan(130);
    }
  });

  it('builds the same trees every time', () => {
    const [a, b] = [ownTrees()[0], ownTrees()[0]];
    expect([...a.geometry.getAttribute('position').array]).toEqual([...b.geometry.getAttribute('position').array]);
  });

  it('gives short trees a young shape and keeps birches rare', () => {
    const rolls = Array.from({ length: 1000 }, (_, i) => i / 1000);
    expect(rolls.filter((r) => treeKind(5, r) === 'spire').length).toBeGreaterThan(600);
    expect(rolls.filter((r) => treeKind(15, r) === 'birch')).toHaveLength(85);
  });
});
