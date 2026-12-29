/** Every lift on the hill as it stands still: its towers, its stations and its ropes. What moves along them is in `carriers.ts`. */

import * as THREE from 'three';
import type { Hill } from '../../../hill/loadHill';
import type { Vec2 } from '../../../hill/types';
import { groomingOf } from '../../../hill/grooming';
import { insideOrBy } from '../../liftRide';
import { LineReach } from '../forest';
import { houseFootprints } from '../village';
import type { LiftLine } from './liftLine';
import { DARK, painted, Shapes, type P3 } from './shapes';
import { buildCarpet, buildTerminals } from './terminals';
import { buildTower } from './towers';

/** A haul rope's thickness, and the longest straight piece it is drawn in, metres. */
export const ROPE_M = 0.055;
const ROPE_PIECE_M = 14;

/**
 * The ropes as thin solids. `attribute ropeSide` points out of the rope at each vertex, for a picture that keeps the rope
 * a pixel wide however far it is (`ropeMaterial`).
 */
function ropes(lifts: readonly LiftLine[], thickM: number): THREE.BufferGeometry {
  const m = new Shapes().from(0, 0, 0);
  const sides: number[] = [];
  for (const lift of lifts) {
    if (lift.kind === 'carpet') continue;
    const round = lift.ropeRound(ROPE_PIECE_M);
    for (let i = 1; i < round.length; i++) {
      const [a, b] = [round[i - 1], round[i]];
      const long = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      if (long < 1e-3) continue;
      const way: P3 = [(b.x - a.x) / long, (b.y - a.y) / long, (b.z - a.z) / long];
      const flat = Math.hypot(way[0], way[2]) || 1;
      const u: P3 = [way[2] / flat, 0, -way[0] / flat];
      const v: P3 = [way[1] * u[2], way[2] * u[0] - way[0] * u[2], -way[1] * u[0]];
      // A three-sided bar, ridge up: the fewest faces that show from every side.
      const out = [90, 210, 330].map((degrees): P3 => {
        const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
        return [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s];
      });
      const at = (p: { x: number; y: number; z: number }, o: P3): P3 => [p.x + (o[0] * thickM) / 2, p.y + (o[1] * thickM) / 2, p.z + (o[2] * thickM) / 2];
      for (let k = 0; k < 3; k++) {
        const [p, q] = [out[k], out[(k + 1) % 3]];
        m.face([at(a, p), at(a, q), at(b, q), at(b, p)], DARK);
        for (const o of [p, q, q, p]) sides.push(...o);
      }
    }
  }
  const geometry = m.geometry();
  geometry.setAttribute('ropeSide', new THREE.Float32BufferAttribute(sides, 3));
  return geometry;
}

/** A rope's material: never thinner than `widest.value` of the picture's height for each metre away, so it does not break up. */
export function ropeMaterial(least: { value: number }): THREE.MeshStandardMaterial {
  const material = painted(0.6);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRopeLeast = least;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 ropeSide;\nuniform float uRopeLeast;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed += ropeSide * max(0.0, uRopeLeast * -(modelViewMatrix * vec4(position, 1.0)).z - ${(ROPE_M / 2).toFixed(4)});`);
  };
  return material;
}

/** Whether a hut may stand at a place: clear of the runs' groomed snow and of the houses. */
function hutRoom(hill: Hill): (p: Vec2) => boolean {
  const runs = hill.runs.map((run) => ({ reach: new LineReach([run.local], groomingOf(run).halfWidthM + 1) }));
  const houses = houseFootprints(hill).map((ring) => ring.map(([x, z]) => ({ x, z })));
  return ({ x, z }) => !runs.some(({ reach }) => reach.near(x, z)) && !houses.some((ring) => insideOrBy(x, z, ring, 3));
}

/** What is lit at the stations by night: the huts' windows and the lamps under the roofs. */
export function stationGlow(hill: Hill, lifts: readonly LiftLine[], glow: Shapes): void {
  buildTerminals(new Shapes(), lifts, hutRoom(hill), glow);
}

/** `ropeLeast`: see `ropeMaterial`; a picture that cannot widen a rope with distance asks for a thicker one. */
export function createLifts(hill: Hill, lifts: readonly LiftLine[], ropeLeast = { value: 0 }, ropeM = ROPE_M): THREE.Group {
  const group = new THREE.Group();
  group.name = 'lifts';
  // One mesh a lift, so a lift out of sight is not drawn; the stations are one more, as two lifts may share a hall.
  for (const lift of lifts) {
    const m = new Shapes();
    lift.towers.forEach((tower, i) => buildTower(m, lift, tower, i + 1));
    if (lift.kind === 'carpet') buildCarpet(m, lift);
    if (!m.empty) group.add(m.mesh('lift-line', painted()));
  }
  const m = new Shapes();
  buildTerminals(m, lifts, hutRoom(hill));
  if (!m.empty) group.add(m.mesh('lift-stations', painted()));
  const rope = new THREE.Mesh(ropes(lifts, ropeM), ropeMaterial(ropeLeast));
  rope.name = 'lift-ropes';
  group.add(rope);
  return group;
}
