import { describe, expect, it } from 'vitest';
import { loadHart } from '../../hill/hart.fixture';
import type { HillTree } from '../../terrain/surroundings';
import { Riding, type RideEvent } from '../riding';
import { clearTrees, standingTrees } from './forest';
import { createRideGround } from './rideGround';
import { buildRunField } from './runField';

const hill = loadHart();
const field = buildRunField([], hill.terrain.localWidth, hill.terrain.localHeight);
const inside = (tree: HillTree) => tree.x > 60 && tree.z > 60 && tree.x < hill.terrain.localWidth - 60 && tree.z < hill.terrain.localHeight - 60;

/** A ground with only `trees` (as found) on it, in the ride's own picture or one that draws them at their full height. */
function groundWith(trees: HillTree[], fullHeight: () => boolean) {
  const drawn = standingTrees(hill, trees);
  return { drawn, ground: createRideGround(hill, { field, shapes: [], trees: drawn, surveyedTrees: trees, rails: [] }, fullHeight) };
}

/** Flies a rider level under the suit past `tree`, `up` metres above its foot and `aside` of its middle. */
function fly(ground: ReturnType<typeof createRideGround>, tree: HillTree, up: number, aside = 0): string[] {
  const ride = new Riding(ground, { gravityScale: 0, dragScale: 0, turnScale: 1, boostStrength: 1, falls: true });
  ride.place(tree.x - 6, tree.z + aside, Math.PI / 2);
  ride.grounded = false;
  ride.y = ground.heightAt(tree.x, tree.z) + up;
  ride.vx = 15;
  const events: RideEvent[] = [];
  // Held level, so the height it meets the tree at is the one asked for.
  for (let t = 0; t < 0.8; t += 1 / 60) {
    ride.vy = 0;
    events.push(...ride.step(1 / 60, { steer: 0, tuck: false, brake: false, boost: false, grab: false }, { wing: false, suit: true }));
  }
  return events.map((event) => event.type);
}

describe('the trees a rider in the air meets', () => {
  const tall = clearTrees(hill).filter(inside).find((tree) => tree.heightM > 24 && tree.heightM < 26 && tree.species !== 'birch')!;

  it.each([
    ['the ride’s own picture', false],
    ['a picture of full-height trees', true],
  ])('stop them up to the top that is drawn, and not above it (%s)', (_name, full) => {
    const { drawn, ground } = groundWith([tall], () => full);
    const top = (full ? tall : drawn[0]).heightM;
    expect(ground.treeAt(tall.x, tall.z)!.heightM).toBe(top);
    for (const up of [6, top * 0.7, top - 1]) expect(fly(ground, tall, up), `${up} m up`).toContain('bump');
    expect(fly(ground, tall, top + 1)).toEqual([]);
  });

  it('are hit at the height of the picture drawing now, when one takes over from another', () => {
    let full = true;
    const { drawn, ground } = groundWith([tall], () => full);
    const between = (drawn[0].heightM + tall.heightM) / 2;
    expect(fly(ground, tall, between)).toContain('bump');
    full = false;
    expect(fly(ground, tall, between)).toEqual([]);
  });

  it('narrow to their tips, so passing beside one is not a knock on its trunk', () => {
    const { ground } = groundWith([tall], () => true);
    expect(fly(ground, tall, 8, 1)).toContain('bump');
    expect(fly(ground, tall, tall.heightM - 0.5, 1)).not.toContain('bump');
  });

  it('do not hide a taller tree behind a nearer one already below the rider', () => {
    const low = { ...tall, x: tall.x + 0.8, heightM: 6 };
    const { ground } = groundWith([low, tall], () => true);
    const y = ground.heightAt(tall.x, tall.z) + 15;
    expect(ground.treeAt(low.x, low.z)!.heightM).toBe(6);
    expect(ground.treeAt(low.x, low.z, 0, y)!.heightM).toBe(tall.heightM);
  });

  it('are the same trees on the snow whichever picture draws: same places, reach and kind', () => {
    const trees = clearTrees(hill).filter(inside);
    const [own, full] = [groundWith(trees, () => false).ground, groundWith(trees, () => true).ground];
    let bare = 0;
    for (const tree of trees) {
      const { heightM: _own, crownM: _ownCrown, ...a } = own.treeAt(tree.x, tree.z)!;
      const { heightM: _full, crownM: _fullCrown, ...b } = full.treeAt(tree.x, tree.z)!;
      expect(a).toEqual(b);
      if (a.x === tree.x && a.z === tree.z) expect(a.bare).toBe(tree.species === 'birch');
      if (a.bare) bare++;
    }
    expect(bare).toBeGreaterThan(0);
  });
});
