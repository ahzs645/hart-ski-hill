/**
 * What the hill's lamps are made of, for both pictures: the posts, which stand by day too, and everything that is lit
 * by night (the lamps themselves, the stations, the huts and the houses' windows) as one mesh drawn in its own colour.
 */

import type * as THREE from 'three';
import type { Hill } from '../../hill/loadHill';
import type { RideWorld } from '../rideRenderer';
import { stationGlow } from './lifts/lifts';
import { CONCRETE, DARK, paint, Shapes, SNOW, STEEL, type P3 } from './lifts/shapes';
import type { NightLamp } from './nightPlan';
import { houseFootprints, houseGlow } from './village';

const LENS = paint('#fff0cf');

/** Each post carries two lamps on a bar, this far to either side of its middle, turned a little apart, radians. */
const HEAD_M = 0.48;
const HEADS_APART = 0.22;

function headFrame(m: Shapes, { at }: NightLamp, heading: number, pitch: number, side: number): Shapes {
  return m.from(at.x + Math.cos(heading) * HEAD_M * side, at.y, at.z - Math.sin(heading) * HEAD_M * side, heading + HEADS_APART * side, pitch);
}

/** The posts: a foot, a mast, and two lamps tilted to its run. Null for a hill without any. */
export function lampPosts(lamps: readonly NightLamp[]): THREE.BufferGeometry | null {
  const m = new Shapes();
  for (const lamp of lamps) {
    if (!lamp.foot) continue;
    const { foot } = lamp;
    const { arm, box, heading, pitch, high } = headOf(lamp, foot);
    m.from(foot.x, foot.y, foot.z, heading);
    m.tube([[0, -0.8, 0], [0, 0.25, 0]], 0.26, CONCRETE, 7);
    m.tube([[0, 0.2, 0], [0, high, 0]], [0.13, 0.07], STEEL, 6);
    m.beam([0, high - 0.12, 0], [0, high - 0.02, arm], 0.07, 0.07, STEEL);
    m.beam([-HEAD_M, high - 0.02, arm], [HEAD_M, high - 0.02, arm], 0.06, 0.06, STEEL);
    for (const side of [-1, 1]) {
      headFrame(m, lamp, heading, pitch, side);
      m.box(...box, 0.66, 0.44, 0.22, DARK, SNOW);
    }
  }
  return m.empty ? null : m.geometry();
}

/** How a post's lamp sits: the way it faces, and its box behind the place its light comes from. */
function headOf({ at, toward }: NightLamp, foot: { x: number; y: number; z: number }) {
  return {
    heading: Math.atan2(toward.x, toward.z),
    pitch: Math.asin(toward.y),
    arm: Math.hypot(at.x - foot.x, at.z - foot.z),
    high: at.y - foot.y,
    box: [0, 0, -0.14] as P3,
  };
}

/** Everything lit by night that stands still, facing out of what it lies on. */
export function nightGlow(hill: Hill, { lifts, lamps }: Pick<RideWorld, 'lifts' | 'lamps'>): THREE.BufferGeometry | null {
  const m = new Shapes();
  stationGlow(hill, lifts, m);
  houseGlow(houseFootprints(hill), hill.land, m);
  for (const lamp of lamps) {
    if (!lamp.foot) continue;
    const { heading, pitch } = headOf(lamp, lamp.foot);
    for (const side of [-1, 1]) headFrame(m, lamp, heading, pitch, side).box(0, 0, 0, 0.58, 0.36, 0.06, LENS);
  }
  return m.empty ? null : m.geometry();
}
