/** What the rider feels of the hill: its shape with shaped snow on it, its surface, trees and rails. */

import type { Hill } from '../../hill/loadHill';
import type { HillTree } from '../../terrain/surroundings';
import type { Rail, RideGround } from '../riding';
import { surfaceIn, type RunField, type RunFields } from './runField';
import { shapedHeight, type SnowShape } from './snowShapes';

const TREE_CELL = 12;
/** Half the length of a board: the slope a rider stands on is the slope over this. */
const STANCE_M = 0.6;

/** The rider's own half-width in the air, with which they meet the narrow top of a tree. */
const BODY_M = 0.35;

/** A tree's top and crown in one picture. */
type Drawn = { heightM: number; crownM: number };
/** How far the branches reach from the middle: the crown as the pictures draw it, a little wider than surveyed. */
const drawn = ({ heightM, crownM }: Drawn) => ({ heightM, crownM: crownM * 1.25 });
type Spot = { x: number; z: number; reach: number; bare: boolean; own: Drawn; full: Drawn };

/** How near a rider in the air comes to a tree's middle at `up` metres from its foot: the trunk's reach, less where the crown closes in to its tip. */
function reachAt({ reach, bare }: Spot, { heightM, crownM }: Drawn, up: number): number {
  return bare ? reach : Math.min(reach, BODY_M + crownM * Math.min(1, Math.max(0, 1 - up / heightM)));
}

export function createRideGround(
  hill: Pick<Hill, 'terrain'>,
  /** `trees` as the ride's own picture draws them, and `surveyedTrees`, the same ones in the same order at their full height. */
  made: { field: RunField; fields?: RunFields; shapes: SnowShape[]; trees: HillTree[]; surveyedTrees?: HillTree[]; rails: Rail[] },
  /** Whether the picture being drawn now shows the trees at their full height (`RideRenderer.fullHeightTrees`). */
  fullHeight: () => boolean = () => false,
): RideGround {
  const { terrain } = hill;
  const { field, fields, shapes } = made;
  const grid = new Map<string, Spot[]>();
  const key = (cx: number, cz: number) => `${cx},${cz}`;
  made.trees.forEach((tree, i) => {
    if (!terrain.contains(tree.x, tree.z, 0)) return;
    const at = key(Math.floor(tree.x / TREE_CELL), Math.floor(tree.z / TREE_CELL));
    const list = grid.get(at) ?? [];
    list.push({
      x: tree.x,
      z: tree.z,
      // One reach for both pictures, so a ride on the snow is the same ride whichever draws it.
      reach: Math.min(1.5, Math.max(0.5, 0.35 + tree.crownM * 0.3)),
      bare: tree.species === 'birch',
      own: tree,
      full: made.surveyedTrees?.[i] ?? tree,
    });
    grid.set(at, list);
  });
  const heightAt = (x: number, z: number) => terrain.elevationAt(x, z) + shapedHeight(shapes, x, z);
  const near = ({ box }: SnowShape, x: number, z: number) => x > box.x0 - 1 && x < box.x1 + 1 && z > box.z0 - 1 && z < box.z1 + 1;

  return {
    rails: made.rails,
    heightAt,
    slopeAt(x, z) {
      const { slopeX, slopeZ } = terrain.sample(x, z);
      if (!shapes.some((shape) => near(shape, x, z))) return { slopeX, slopeZ };
      const h = (dx: number, dz: number) => shapedHeight(shapes, x + dx, z + dz);
      return {
        slopeX: slopeX + (h(STANCE_M, 0) - h(-STANCE_M, 0)) / (2 * STANCE_M),
        slopeZ: slopeZ + (h(0, STANCE_M) - h(0, -STANCE_M)) / (2 * STANCE_M),
      };
    },
    surfaceAt: (x, z) => (fields ? fields.surfaceAt(x, z) : surfaceIn(field, x, z)),
    clamp: (p) => terrain.clampToExtent(p, 5),
    treeAt(x, z, margin = 0, y) {
      const picture = fullHeight() ? 'full' : 'own';
      const cx = Math.floor(x / TREE_CELL);
      const cz = Math.floor(z / TREE_CELL);
      let hit: Spot | null = null;
      let hitReach = 0;
      let closest = Infinity;
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const tree of grid.get(key(cx + i, cz + j)) ?? []) {
            const d = Math.hypot(x - tree.x, z - tree.z);
            if (d >= tree.reach + margin) continue;
            let { reach } = tree;
            if (y !== undefined) {
              const up = y - heightAt(tree.x, tree.z);
              if (up > tree[picture].heightM) continue;
              reach = reachAt(tree, tree[picture], up);
              if (d >= reach + margin) continue;
            }
            if (d - reach < closest) [hit, hitReach, closest] = [tree, reach, d - reach];
          }
        }
      }
      return hit && { x: hit.x, z: hit.z, reach: hitReach, ...drawn(hit[picture]), bare: hit.bare };
    },
  };
}
