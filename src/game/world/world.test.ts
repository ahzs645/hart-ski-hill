import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { decodeTrees, Land, SEAM_M, Surroundings } from '../../terrain/surroundings';
import { Terrain } from '../../terrain/terrain';
import type { HillMeta } from '../../hill/types';
import { bendLimb } from '../figure/skeleton';
import { groomingOf } from '../../hill/grooming';
import { buildRunField, surfaceIn } from './runField';
import { kicker, mogulField, shapedHeight } from './snowShapes';
import { bakeSun } from './sunBake';
import { SnowTracks, TRACK_LEVEL } from './tracks';
import { distanceToPath, stations } from './village';

const folder = new URL('../../../public/hills/hart-highlands/', import.meta.url);
const read = (file: string): ArrayBuffer => {
  const bytes = readFileSync(new URL(file, folder));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const meta = JSON.parse(readFileSync(new URL('hill.json', folder), 'utf8')) as HillMeta;
const terrain = new Terrain(meta.terrain, read(meta.terrain.file));
const around = new Surroundings(meta.surroundings!, read(meta.surroundings!.file), meta.terrain.baseElevation);

describe('land around the hill', () => {
  const land = new Land(terrain, around);

  it('is the hill itself inside the grid and the coarse land beyond the seam', () => {
    expect(land.elevationAt(200, 200)).toBe(terrain.elevationAt(200, 200));
    expect(land.elevationAt(-SEAM_M - 5, 200)).toBe(around.elevationAt(-SEAM_M - 5, 200));
  });

  it('has no step anywhere along the seam', () => {
    for (let z = 0; z <= terrain.localHeight; z += 25) {
      for (let x = -SEAM_M - 4; x < 2; x += 1) {
        expect(Math.abs(land.elevationAt(x + 1, z) - land.elevationAt(x, z))).toBeLessThan(1.6);
      }
    }
  });

  it('reads every tree, at believable sizes', () => {
    const trees = decodeTrees(meta.trees!, read(meta.trees!.file));
    expect(trees).toHaveLength(meta.trees!.count);
    const heights = trees.map((t) => t.heightM).sort((a, b) => a - b);
    expect(heights[0]).toBeGreaterThan(1.5);
    expect(heights[heights.length >> 1]).toBeGreaterThan(10);
    expect(heights[heights.length - 1]).toBeLessThan(52);
  });

  it('rejects files of the wrong size', () => {
    expect(() => new Surroundings(meta.surroundings!, new ArrayBuffer(8), 0)).toThrow(/expected/);
    expect(() => decodeTrees(meta.trees!, new ArrayBuffer(8))).toThrow(/expected/);
  });
});

describe('run field', () => {
  const field = buildRunField([{ line: [{ x: 20, z: 0 }, { x: 20, z: 60 }], halfWidthM: 7, firm: 0.75 }], 40, 60);
  const at = (x: number, z: number) => {
    const k = (Math.round(z / field.cellM) * field.width + Math.round(x / field.cellM)) * 4;
    return [...field.data.slice(k, k + 4)];
  };

  it('grooms the run only, and measures across it', () => {
    expect(at(20, 30)[1]).toBe(1);
    expect(at(30, 30)[1]).toBe(0);
    expect(Math.abs(at(24, 30)[0])).toBeCloseTo(4);
    expect(at(24, 30)[0]).toBeCloseTo(-at(16, 30)[0]);
    expect(Math.abs(at(24, 30)[2])).toBeCloseTo(1.75);
  });

  it('tells the rider what it shows: firm on the run, soft beside it', () => {
    expect(surfaceIn(field, 22, 30)).toMatchObject({ groomed: 1, firm: expect.closeTo(0.75) });
    expect(surfaceIn(field, 35, 30)).toEqual({ groomed: 0, firm: 0 });
  });
});

describe('grooming', () => {
  it('gets narrower and harder with difficulty, and gives moguls only to a run known to have them', () => {
    const levels = ['easy', 'intermediate', 'advanced', 'expert'].map((difficulty) => groomingOf({ difficulty } as never));
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i].halfWidthM).toBeLessThan(levels[i - 1].halfWidthM);
      expect(levels[i].firm).toBeGreaterThan(levels[i - 1].firm);
    }
    expect(levels.some((level) => level.moguls)).toBe(false);
    expect(groomingOf({ difficulty: 'advanced', moguls: true, widthM: 20 } as never)).toMatchObject({ moguls: true, halfWidthM: 10 });
  });
});

describe('shaped snow', () => {
  it('has bumps inside a mogul run, level at its edge', () => {
    const field = mogulField({ local: [{ x: 0, z: 0 }, { x: 0, z: 100 }], lengthM: 100 }, 6);
    const heights = Array.from({ length: 400 }, (_, i) => field.heightAt(i % 2 ? 2.1 : 0, 20 + i * 0.1));
    expect(Math.max(...heights)).toBeGreaterThan(0.45);
    expect(Math.min(...heights)).toBeLessThan(0.1);
    expect(field.heightAt(6, 50)).toBeCloseTo(0);
  });

  it('builds a jump up to a lip and back to the ground', () => {
    const jump = kicker({ x: 0, z: 0 }, 0, 1);
    expect(shapedHeight([jump], 0, 0)).toBe(0);
    expect(shapedHeight([jump], 0, 5.6)).toBeCloseTo(1);
    expect(shapedHeight([jump], 0, 11.3)).toBe(0);
    expect(shapedHeight([jump], 4, 5.6)).toBe(0);
  });
});

describe('baked sun', () => {
  it('casts a shadow away from the sun, as long as the height and sun angle give', () => {
    const size = 64;
    const ground = new Float32Array(size * size);
    const tops = ground.slice();
    for (let r = 20; r < 44; r++) tops[r * size + 40] = 10;
    // Sun in the east at 45 degrees: a 10 m wall shades 10 m to the west.
    const sun = bakeSun({ size, cellM: 1, ground, tops, sun: { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0 } });
    expect(sun[32 * size + 35]).toBeLessThan(80);
    expect(sun[32 * size + 24]).toBeGreaterThan(200);
    expect(sun[32 * size + 45]).toBeGreaterThan(200);
  });
});

describe('snow tracks', () => {
  const lowest = (tracks: SnowTracks) => Math.min(...(tracks.texture.image.data as Uint8Array));

  it('keeps a mark while the rider moves on, and drops it once out of range', () => {
    const tracks = new SnowTracks(128, 0.1);
    tracks.moveTo(50, 50);
    tracks.press(50, 50, 50, 51, 0.2, 60);
    expect(lowest(tracks)).toBe(TRACK_LEVEL - 60);
    tracks.moveTo(53, 50);
    expect(lowest(tracks)).toBe(TRACK_LEVEL - 60);
    tracks.moveTo(60, 50);
    expect(lowest(tracks)).toBe(TRACK_LEVEL);
  });
});

describe('paths', () => {
  it('spaces stations evenly round corners', () => {
    const line = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }];
    expect(stations(line, 4).map((s) => [s.x, s.z])).toEqual([[0, 0], [4, 0], [8, 0], [10, 2], [10, 6], [10, 10]].slice(0, 5));
    expect(distanceToPath(13, 5, line)).toBe(3);
  });
});

describe('joints', () => {
  it('keeps both bones at length and bends the way it is told', () => {
    const hip = new Vector3(0, 1, 0);
    const foot = new Vector3(0, 0.4, 0);
    const knee = bendLimb(hip, foot, 0.43, 0.43, new Vector3(0, 0, 1)).joint;
    expect(knee.distanceTo(hip)).toBeCloseTo(0.43);
    expect(knee.distanceTo(foot)).toBeCloseTo(0.43);
    expect(knee.z).toBeGreaterThan(0.2);
  });

  it('pulls in a target that is out of reach', () => {
    const hand = new Vector3(5, 0, 0);
    bendLimb(new Vector3(), hand, 0.3, 0.3, new Vector3(0, 1, 0));
    expect(hand.length()).toBeCloseTo(0.6, 2);
  });
});
