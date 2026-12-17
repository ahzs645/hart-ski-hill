/**
 * What hangs from a lift's rope, each in its own frame: the grip at the origin, `y` up, `z` the way it
 * goes and `x` to the left. The tower is always on the left, so every hanger bows out to the right to
 * pass its wheels. A near model and a far one of a few faces for each.
 */

import type * as THREE from 'three';
import { CABIN_FLOOR_M, CHAIR_FEET_M } from '../../liftRide';
import { DARK, GLASS, ORANGE, paint, PALE, Shapes, STEEL, type P3, type Rgb } from './shapes';

const PAD = paint('#3f6f86');
const CABIN = [paint('#b5402f'), paint('#2f6f7c')] as const;

/** The chair's seat under the rope: half a metre over the feet of who sits on it (`CHAIR_FEET_M`). */
const SEAT_Y = 0.5 - CHAIR_FEET_M;
const SEAT_M = 0.52;
/** Where the safety bar turns, under the rope and behind the middle of the seat. */
export const BAR_PIVOT: P3 = [0, -3.02, -0.16];
/** How far back the bar is thrown when it is up. */
export const BAR_UP = -1.9;

/** A hanger from the grip to `y`, bowing out past the wheels. */
function hanger(m: Shapes, y: number): void {
  m.box(0, 0.02, 0, 0.14, 0.18, 0.46, STEEL);
  m.tube([[0, -0.05, 0], [-0.24, -0.28, 0], [-0.3, -0.7, 0], [-0.26, -1.15, 0], [0, y + 0.22, 0], [0, y, 0]], 0.05, DARK, 6);
}

function chairFrame(m: Shapes, seats: number): void {
  const half = (seats * SEAT_M) / 2 + 0.06;
  hanger(m, -2.05);
  for (const s of [1, -1]) {
    // One bent bar a side: over the top, down behind the seat and under it.
    m.tube([[0, -2.05, 0], [s * half * 0.8, -2.1, -0.05], [s * half, -2.4, -0.1], [s * half, -3.5, -0.24], [s * half, SEAT_Y - 0.06, -0.2], [s * half, SEAT_Y - 0.06, 0.3]], 0.034, DARK, 6);
  }
  m.beam([-half, SEAT_Y - 0.07, 0.2], [half, SEAT_Y - 0.07, 0.2], 0.05, 0.05, DARK);
  m.beam([-half, SEAT_Y - 0.07, -0.18], [half, SEAT_Y - 0.07, -0.18], 0.05, 0.05, DARK);
  for (let i = 0; i < seats; i++) {
    const x = (i - (seats - 1) / 2) * SEAT_M;
    m.beam([x, SEAT_Y - 0.03, -0.24], [x, SEAT_Y, 0.32], SEAT_M - 0.04, 0.08, PAD);
    m.beam([x, SEAT_Y + 0.14, -0.3], [x, SEAT_Y + 0.58, -0.38], SEAT_M - 0.06, 0.06, PAD);
  }
}

/** The safety bar about its pivot, thrown back by `turn`; at 0 it lies across the lap, with a rest for the feet under it. */
function bar(m: Shapes, seats: number, pivot: P3 = [0, 0, 0], turn = 0): void {
  const half = (seats * SEAT_M) / 2 - 0.02;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const at = (x: number, up: number, on: number): P3 => [pivot[0] + x, pivot[1] + up * c - on * s, pivot[2] + up * s + on * c];
  for (const k of [1, -1]) m.tube([at(k * half, 0, 0), at(k * half, -0.26, 0.36), at(k * half, -0.52, 0.56)], 0.022, STEEL, 5);
  m.tube([at(-half, -0.52, 0.56), at(half, -0.52, 0.56)], 0.028, ORANGE, 6);
  for (const x of [-SEAT_M / 2, SEAT_M / 2].map((v) => v * Math.max(1, seats / 2))) {
    m.tube([at(x, -0.52, 0.56), at(x, -1.18, 0.68)], 0.018, STEEL, 5);
    m.tube([at(x - 0.3, -1.18, 0.68), at(x + 0.3, -1.18, 0.68)], 0.022, STEEL, 5);
  }
}

/** A chair with its bar up, as it goes round empty. */
export function chair(seats: number): THREE.BufferGeometry {
  const m = new Shapes();
  chairFrame(m, seats);
  bar(m, seats, BAR_PIVOT, BAR_UP);
  return m.geometry();
}

/** The chair the rider is on, and its bar, which is put down on the way. */
export function riddenChair(seats: number): THREE.BufferGeometry {
  const m = new Shapes();
  chairFrame(m, seats);
  return m.geometry();
}

export function safetyBar(seats: number): THREE.BufferGeometry {
  const m = new Shapes();
  bar(m, seats);
  return m.geometry();
}

export function farChair(seats: number): THREE.BufferGeometry {
  const m = new Shapes();
  const half = (seats * SEAT_M) / 2 + 0.06;
  m.beam([0, 0, 0], [0, -2.05, 0], 0.11, 0.11, DARK);
  m.beam([-half, -2.1, -0.05], [half, -2.1, -0.05], 0.1, 0.1, DARK);
  for (const s of [1, -1]) m.beam([s * half, -2.1, -0.05], [s * half, SEAT_Y, -0.2], 0.09, 0.09, DARK);
  m.box(0, SEAT_Y - 0.02, 0.04, half * 2, 0.1, 0.56, PAD);
  m.box(0, SEAT_Y + 0.36, -0.34, half * 2, 0.5, 0.08, PAD);
  return m.geometry();
}

/** A cabin's outline at a height: a rectangle with its corners cut off, anticlockwise from below, as `loft` goes up from it. */
function outline(x: number, z: number, y: number): P3[] {
  const [a, b] = [x * 0.62, z * 0.66];
  return [[a, y, z], [-a, y, z], [-x, y, b], [-x, y, -b], [-a, y, -z], [a, y, -z], [x, y, -b], [x, y, b]];
}

/** The benches' tops, under the rope. */
const CABIN_SEAT_Y = 0.46 - CABIN_FLOOR_M;
const SILL: P3[] = outline(1.03, 1.14, -3.36);
const LINTEL: P3[] = outline(0.95, 1.04, -2.36);

/**
 * A cabin for eight: a body to the sill, posts, and a roof. Its windows are open, so it can be seen into and out of;
 * a far one's are dark glass.
 */
export function cabin(colour: 0 | 1, far = false): THREE.BufferGeometry {
  const m = new Shapes();
  const body = CABIN[colour];
  // Up the outside from a narrow floor to the sill.
  const shell = [outline(0.8, 0.88, -4.48), outline(0.98, 1.08, -4.1), SILL];
  const stripe = (i: number): Rgb => (i === 0 ? DARK : body);
  if (far) {
    m.loft([...shell, LINTEL, outline(0.7, 0.8, -2.06)], (i) => (i < 2 ? stripe(i) : i === 2 ? GLASS : PALE), DARK);
    m.beam([0, 0, 0], [0, -2.1, 0], 0.13, 0.13, DARK);
    return m.geometry();
  }
  m.loft(shell, stripe, DARK, [true, false]);
  // Down the inside to the floor.
  const inside = [outline(0.97, 1.08, -3.36), outline(0.92, 1.02, -4.28)];
  m.loft(inside, () => PALE, DARK, [false, false]);
  m.slab(outline(0.84, 0.94, 0).map(([x, , z]) => [x, z] as const), -4.36, -CABIN_FLOOR_M, DARK);
  // The sill joins the two.
  SILL.forEach((p, i) => {
    const j = (i + 1) % SILL.length;
    m.face([p, inside[0][i], inside[0][j], SILL[j]], DARK);
  });
  SILL.forEach((p, i) => m.beam(p, LINTEL[i], 0.07, 0.07, DARK));
  m.loft([outline(0.98, 1.07, -2.4), outline(0.98, 1.07, -2.28), outline(0.7, 0.8, -2.04)], (i) => (i === 0 ? DARK : PALE), PALE);
  for (const s of [1, -1]) {
    m.box(0, CABIN_SEAT_Y - 0.05, s * 0.74, 1.6, 0.1, 0.46, PAD);
    m.box(0, CABIN_SEAT_Y + 0.28, s * 0.99, 1.4, 0.4, 0.06, PAD);
    m.box(0, CABIN_SEAT_Y - 0.28, s * 0.86, 1.5, 0.36, 0.08, DARK);
    // Skis and boards ride outside, beside the doors.
    m.box(s * 1.1, -3.98, 0.62, 0.2, 0.16, 0.6, DARK);
    m.box(s * 1.1, -3.3, 0.62, 0.16, 0.06, 0.6, DARK);
    m.box(s * 1.04, -3.72, 0, 0.03, 0.74, 0.05, DARK);
  }
  hanger(m, -2.02);
  return m.geometry();
}

/** The drum a tow bar's cord winds into: dark, as a pale one is lost against the snow. */
function drum(m: Shapes): void {
  m.beam([0, 0, 0], [0, -0.34, 0], 0.05, 0.05, DARK);
  m.box(0, 0.01, 0, 0.1, 0.12, 0.2, STEEL);
  m.tube([[0, -0.32, 0], [0, -0.84, 0]], 0.13, DARK, 10);
  m.tube([[0, -0.84, 0], [0, -0.94, 0]], [0.13, 0.05], ORANGE, 10);
}
/** Where the cord leaves the drum. */
export const DRUM_Y = -0.92;
const HANDLE_M = 0.85;

/** The T about the top of its handle, its bar `HANDLE_M` below. */
function tee(m: Shapes, y: number): void {
  m.tube([[0, y, 0], [0, y - HANDLE_M, 0]], 0.03, DARK, 6);
  m.tube([[-0.5, y - HANDLE_M + 0.07, 0], [-0.3, y - HANDLE_M, 0], [0.3, y - HANDLE_M, 0], [0.5, y - HANDLE_M + 0.07, 0]], 0.045, DARK, 6);
}
export const TEE_M = HANDLE_M;

export function towBar(): THREE.BufferGeometry {
  const m = new Shapes();
  drum(m);
  m.beam([0, DRUM_Y, 0], [0, DRUM_Y - 0.35, 0], 0.02, 0.02, DARK);
  tee(m, DRUM_Y - 0.35);
  return m.geometry();
}

/** The bar a rider holds in its three parts: the drum on the rope, the cord a metre long, and the T. */
export function riddenBar(): { drum: THREE.BufferGeometry; cord: THREE.BufferGeometry; tee: THREE.BufferGeometry } {
  const [a, b, c] = [new Shapes(), new Shapes(), new Shapes()];
  drum(a);
  b.beam([0, 0, 0], [0, 0, 1], 0.016, 0.016, DARK);
  tee(c, 0);
  return { drum: a.geometry(), cord: b.geometry(), tee: c.geometry() };
}
