import { describe, expect, it } from 'vitest';
import { FOREST_ZONES } from '../../hill/forestZones';
import { treeModel } from './forest';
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

  it('gives a cedar, a hemlock and a pine shapes that hold at any width', () => {
    // Every model is stretched to its tree's height and crown, so what tells them apart is in proportion.
    const shape = (id: string) => {
      const { geometry } = ownTrees().find((model) => model.id === id)!;
      const position = geometry.getAttribute('position');
      const snow = geometry.getAttribute('aSnow');
      let [crown, trunk, green, top, tip] = [0, 0, Infinity, 0, 0];
      for (let i = 0; i < position.count; i++) {
        const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
        if (snow.getY(i) > 0) [crown, green] = [Math.max(crown, Math.hypot(x, z)), Math.min(green, y)];
        else if (y === 0) trunk = Math.max(trunk, Math.hypot(x, z));
        if (y > top) [top, tip] = [y, Math.hypot(x, z)];
      }
      return { trunk: trunk / crown, green: green / top, tip };
    };
    const spruce = shape('spruce');
    expect(shape('pine').green).toBeGreaterThan(0.25);
    expect(spruce.green).toBeLessThan(0.1);
    expect(shape('cedar').trunk).toBeGreaterThan(spruce.trunk * 1.2);
    expect(shape('pine').trunk).toBeLessThan(spruce.trunk);
    expect(spruce.tip).toBeLessThan(0.01);
    expect(shape('hemlock').tip).toBeGreaterThan(0.3);
  });
});

describe('treeModel', () => {
  it('has a model that is built for every species a zone names, a spire for a young conifer', () => {
    const built = new Set(ownTrees().map(({ id }) => id));
    for (const { young = false, species } of Object.values(FOREST_ZONES).flat()) {
      for (const [id] of species) {
        const model = treeModel({ species: id, young });
        expect(built).toContain(model);
        expect(model === 'spire', id).toBe(young);
        expect(model === 'birch', id).toBe(id === 'birch');
      }
    }
  });
});
