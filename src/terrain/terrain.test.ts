import { describe, expect, it } from 'vitest';
import { Terrain } from './terrain';
import type { TerrainMeta } from '../hill/types';

const meta: TerrainMeta = {
  file: 'terrain.bin',
  width: 3,
  height: 2,
  encoding: 'int16-decimetres',
  baseElevation: 100,
  pixelSize: 10,
  utm: { zone: 10, northern: true, west: 0, north: 0 },
  bounds: { west: 0, south: 0, east: 0, north: 0 },
  stats: {
    minElevation: 100,
    maxElevation: 112,
    reliefM: 12,
    meanElevation: 106,
    gridMinElevation: 100,
    gridMaxElevation: 112,
    areaM2: 0,
    areaHa: 0,
    areaAcres: 0,
    meanSlopeDeg: 0,
    steepestSlopeDegP95: 0,
    maxSlopeDeg: 0,
    gridWidth: 3,
    gridHeight: 2,
    gridSpacingM: 10,
    gridExtentM: { width: 20, height: 10 },
  },
};

function makeTerrain(): Terrain {
  // Row 0 (north): 100, 105, 110 ; Row 1 (south): 102, 107, 112
  const values = [0, 50, 100, 20, 70, 120];
  const buffer = new ArrayBuffer(values.length * 2);
  const view = new DataView(buffer);
  values.forEach((v, i) => view.setInt16(i * 2, v, true));
  return new Terrain(meta, buffer);
}

describe('Terrain', () => {
  it('decodes int16 decimetre heights', () => {
    const terrain = makeTerrain();
    expect(terrain.localWidth).toBe(20);
    expect(terrain.localHeight).toBe(10);
    expect(terrain.minElevation).toBe(100);
    expect(terrain.maxElevation).toBe(112);
    expect(terrain.elevationAt(0, 0)).toBe(100);
    expect(terrain.elevationAt(20, 10)).toBe(112);
  });

  it('bilinearly interpolates between grid vertices', () => {
    const terrain = makeTerrain();
    expect(terrain.elevationAt(10, 0)).toBeCloseTo(105, 5);
    expect(terrain.elevationAt(10, 5)).toBeCloseTo(106, 5);
    expect(terrain.elevationAt(15, 5)).toBeCloseTo(108.5, 5);
  });

  it('measures slope and clamps outside the grid', () => {
    const terrain = makeTerrain();
    const sample = terrain.sample(10, 5);
    expect(sample.slopeX).toBeCloseTo(0.5, 3);
    expect(sample.slopeZ).toBeCloseTo(0.2, 3);
    expect(terrain.elevationAt(-50, -50)).toBe(100);
    expect(terrain.elevationAt(100, 100)).toBe(112);
  });
});
