import { describe, expect, it } from 'vitest';
import { FOREST_ZONES, placeRoll, treeSpecies, type ForestZone } from './forestZones';
import { loadPackage } from './package.fixture';

const zones = Object.keys(FOREST_ZONES) as ForestZone[];

describe('the forest zones', () => {
  it.each(zones)('share out every size of tree in full (%s)', (zone) => {
    const sizes = FOREST_ZONES[zone];
    expect(sizes[sizes.length - 1].below).toBe(Infinity);
    for (const { species } of sizes) expect(species.reduce((sum, [, share]) => sum + share, 0)).toBeCloseTo(1, 9);
  });

  it('draw a species by size, the same roll always the same', () => {
    expect(treeSpecies('SBS', 3, 0.1)).toEqual({ species: 'fir', young: true });
    expect(treeSpecies('SBS', 3, 0.9)).toEqual({ species: 'spruce', young: true });
    expect(treeSpecies('SBS', 30, 0.97)).toEqual({ species: 'birch', young: false });
    expect(treeSpecies('ICH', 30, 0.1)).toEqual({ species: 'westernRedcedar', young: false });
    expect(treeSpecies('ICH', 30, 1)).toEqual({ species: 'birch', young: false });
  });
});

describe('a hill’s trees', () => {
  it.each(['hart-highlands', 'revelstoke'])('have the species of the forest its package names, by their surveyed height (%s)', (id) => {
    const hill = loadPackage(id);
    const zone = hill.meta.forest!.zone!;
    expect(zones).toContain(zone);
    const wrong = hill.trees.filter((tree) => {
      const { species, young } = treeSpecies(zone, tree.heightM, placeRoll(tree.x, tree.z));
      return tree.species !== species || tree.young !== young;
    });
    expect(wrong).toHaveLength(0);
    // The rolls are even, so the tall trees come out near the table's shares.
    const tall = hill.trees.filter((tree) => tree.heightM >= 15);
    for (const [species, share] of FOREST_ZONES[zone].at(-1)!.species) {
      expect(tall.filter((tree) => tree.species === species).length / tall.length, species).toBeCloseTo(share, 1);
    }
  });
});
