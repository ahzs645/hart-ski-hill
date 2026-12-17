/** What the rider feels of the hill: its shape with shaped snow on it, its surface, trees and rails. */

import type { Hill } from '../../hill/loadHill';
import type { HillTree } from '../../terrain/surroundings';
import type { Rail, RideGround } from '../riding';
import { treeKind, treeRoll } from './forest';
import { surfaceIn, type RunField, type RunFields } from './runField';
import { shapedHeight, type SnowShape } from './snowShapes';

const TREE_CELL = 12;
/** Half the length of a board: the slope a rider stands on is the slope over this. */
const STANCE_M = 0.6;

type Spot = { x: number; z: number; reach: number; heightM: number; bare: boolean };

export function createRideGround(
  hill: Pick<Hill, 'terrain'>,
  made: { field: RunField; fields?: RunFields; shapes: SnowShape[]; trees: HillTree[]; rails: Rail[] },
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
      reach: Math.min(1.5, Math.max(0.5, 0.35 + tree.crownM * 0.3)),
      heightM: tree.heightM,
      bare: treeKind(tree.heightM, treeRoll(tree, i)) === 'birch',
    });
    grid.set(at, list);
  });
  const near = ({ box }: SnowShape, x: number, z: number) => x > box.x0 - 1 && x < box.x1 + 1 && z > box.z0 - 1 && z < box.z1 + 1;

  return {
    rails: made.rails,
    heightAt: (x, z) => terrain.elevationAt(x, z) + shapedHeight(shapes, x, z),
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
    treeAt(x, z, margin = 0) {
      const cx = Math.floor(x / TREE_CELL);
      const cz = Math.floor(z / TREE_CELL);
      let hit: Spot | null = null;
      let closest = Infinity;
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const tree of grid.get(key(cx + i, cz + j)) ?? []) {
            const d = Math.hypot(x - tree.x, z - tree.z);
            if (d < tree.reach + margin && d - tree.reach < closest) [hit, closest] = [tree, d - tree.reach];
          }
        }
      }
      return hit;
    },
  };
}
