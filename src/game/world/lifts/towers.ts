/** A lift's towers: a tube on a footing with a ladder, the arm across it, and on each side the wheels the rope runs over. */

import type { LiftLine, Tower } from './liftLine';
import { letter } from './lettering';
import { CONCRETE, CREAM, DARK, ORANGE, SNOW, STEEL, type Shapes } from './shapes';

const SIDES = [1, -1] as const;

export function buildTower(m: Shapes, lift: LiftLine, tower: Tower, number: number): void {
  const { tx, tz } = lift.at(tower.s);
  const heading = Math.atan2(tx, tz);
  const { half } = lift;
  const top = tower.rope - tower.ground;
  m.from(tower.x, tower.ground, tower.z, heading);
  if (lift.kind === 'drag') {
    // A drag lift's mast is slight, with one wheel a side.
    const arm = top + (tower.holdsDown ? 0.35 : -0.3);
    m.tube([[0, -1, 0], [0, 0.15, 0]], 0.38, CONCRETE, 10);
    m.tube([[0, 0, 0], [0, arm, 0]], [0.16, 0.11], STEEL, 10);
    m.box(0, arm, 0, half * 2 + 0.3, 0.14, 0.16, STEEL);
    for (const s of SIDES) {
      const r = 0.15;
      const y = top + (tower.holdsDown ? r : -r) + 0.02;
      m.wheel(s * half, y, 0.2, r, 0.07, DARK, 10);
      m.wheel(s * half, y, -0.2, r, 0.07, DARK, 10);
      m.beam([s * half, arm, 0], [s * half, y, 0], 0.06, 0.1, STEEL);
      m.beam([s * half, y, -0.28], [s * half, y, 0.28], 0.04, 0.07, STEEL);
    }
    return pad(m, tower, 0.16);
  }

  const gondola = lift.kind === 'gondola';
  const foot = gondola ? 0.56 : 0.42;
  const neck = foot * 0.72;
  const wheels = gondola ? 8 : 6;
  const r = 0.2;
  // Where the rope is held down the wheels sit on it and the arm goes over them.
  const way = tower.holdsDown ? 1 : -1;
  const arm = top + way * (r * 2 + 0.42);
  m.tube([[0, -1.6, 0], [0, 0.22, 0]], foot + 0.42, CONCRETE, 12);
  m.tube([[0, 0.2, 0], [0, 0.32, 0]], [foot + 0.4, foot + 0.2], SNOW, 12);
  m.tube([[0, 0, 0], [0, arm, 0]], [foot, neck], STEEL, 12);
  const joint = arm * 0.52;
  const about = foot + (neck - foot) * 0.52;
  m.tube([[0, joint - 0.06, 0], [0, joint + 0.06, 0]], about + 0.1, STEEL, 12);

  // The ladder goes up the uphill side.
  const ladder = foot + 0.16;
  for (const s of SIDES) m.beam([s * 0.2, 0.9, ladder], [s * 0.2, arm, ladder - 0.1], 0.04, 0.04, DARK);
  for (let y = 1.2; y < arm - 0.3; y += 0.6) m.beam([-0.2, y, ladder - 0.05], [0.2, y, ladder - 0.05], 0.03, 0.03, DARK);

  m.box(0, arm, 0, half * 2 + 0.7, 0.34, 0.42, STEEL);
  // A frame over the arm, from which the wheels are lifted off for work.
  for (const s of SIDES) m.box(s * (half + 0.2), arm + 0.65, 0, 0.1, 1.1, 0.1, STEEL);
  m.box(0, arm + 1.2, 0, half * 2 + 0.6, 0.12, 0.12, STEEL);

  const pitch = Math.atan(tower.slope);
  const long = (wheels - 1) * 0.46;
  for (const s of SIDES) {
    const at = lift.at(tower.s, -s * half);
    m.from(at.x, tower.rope, at.z, heading, pitch);
    const y = way * (r + 0.02);
    for (let i = 0; i < wheels; i++) m.wheel(0, y, (i / (wheels - 1) - 0.5) * long, r, 0.1, DARK, 10);
    // The beam that carries them is on the tower's side: the chairs pass on the other.
    m.box(-s * 0.12, y, 0, 0.07, 0.16, long + 0.5, STEEL);
    m.box(-s * 0.12, way * (r * 2 + 0.2), 0, 0.12, 0.34, 0.5, STEEL);
    const walk = -s * 0.78;
    const deck = -0.95;
    m.box(walk, deck, 0, 0.5, 0.05, long + 1.1, DARK);
    for (const e of [-1, 0, 1]) m.box(walk - s * 0.24, deck + 0.5, (e * (long + 1)) / 2, 0.04, 1, 0.04, STEEL);
    for (const h of [0.55, 1]) m.box(walk - s * 0.24, deck + h, 0, 0.04, 0.04, long + 1.05, STEEL);
  }

  // Its number, read by those riding up.
  m.from(tower.x, tower.ground, tower.z, heading + Math.PI);
  const plate = Math.min(arm - 1.4, 5.2);
  m.box(0, plate, foot + 0.06, 0.86, 0.7, 0.05, CREAM);
  letter(m, String(number), 0, plate, foot + 0.105, 0.46, 0.66, DARK);
  m.from(tower.x, tower.ground, tower.z, heading);
  pad(m, tower, foot);
}

/** Foam round the foot of a tower that stands by a run. */
function pad(m: Shapes, tower: Tower, radius: number): void {
  if (!tower.padded) return;
  m.tube([[0, -0.4, 0], [0, 2, 0]], radius + 0.24, ORANGE, 10);
  for (const y of [0.55, 1.55]) m.tube([[0, y, 0], [0, y + 0.06, 0]], radius + 0.26, DARK, 10);
}
