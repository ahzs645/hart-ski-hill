import { describe, expect, it } from 'vitest';
import { arrowsAlong, contourAt, snowColour } from './winterBasemap';

const bright = (c: [number, number, number]) => c[0] + c[1] + c[2];

describe('winter basemap', () => {
  it('lights slopes that face north-west and shades the ones that face away', () => {
    const level = bright(snowColour(0, 0, 0));
    // Ground rising to the south-east faces north-west.
    expect(bright(snowColour(0.3, 0.3, 0))).toBeGreaterThan(level);
    expect(bright(snowColour(-0.3, -0.3, 0))).toBeLessThan(level - 60);
  });

  it('tints the ground under trees', () => {
    const [red, green] = snowColour(0, 0, 1);
    expect(green).toBeGreaterThan(red);
    expect(bright([red, green, 0])).toBeLessThan(bright(snowColour(0, 0, 0)));
  });

  it('puts a contour where the height crosses its level', () => {
    // Height is 10 m per column over 4 columns and 3 rows; 15 m lies at column 1.5.
    const heights = Array.from({ length: 12 }, (_, i) => (i % 4) * 10);
    const pieces = contourAt(heights, 4, 3, 15);
    expect(pieces).toHaveLength(8);
    expect(pieces.filter((_, i) => i % 2 === 0)).toEqual([1.5, 1.5, 1.5, 1.5]);
  });

  it('spaces arrows along a run and points them down it', () => {
    const line = [
      { x: 0, z: 0 },
      { x: 30, z: 0 },
      { x: 30, z: 30 },
    ];
    expect(arrowsAlong(line, 20)).toEqual([
      [10, 0, 1, 0],
      [30, 0, 1, 0],
      [30, 20, 0, 1],
    ]);
  });
});
