/**
 * The two ends of each lift. Each is laid about its wheel's axle at the platform's height, facing in along the line: so
 * `z` runs towards the other end, and the side going up is at -x at the bottom and at +x at the top.
 */

import type { Vec2 } from '../../../hill/types';
import { letter } from './lettering';
import type { LiftLine, Terminal } from './liftLine';
import { CONCRETE, CREAM, DARK, GLASS, ORANGE, paint, PALE, RED, SNOW, STEEL, TIMBER, Shapes, type P3 } from './shapes';

const SHELL = paint('#d4d9de');
const TRIM = paint('#3f8793');
const BELT = paint('#23272c');
const COVER = paint('#8fa3ad');
/** What is lit by night, on top of the panes and ceilings it lies on: a room behind glass, and a lamp under a roof. */
const ROOM = paint('#f0b365');
const LAMP = paint('#ffe6b8');

export interface End {
  lift: LiftLine;
  at: Terminal;
  top: boolean;
  x: number;
  z: number;
  heading: number;
  /** Which way the side going up lies: -1 or 1 along `x`. */
  up: 1 | -1;
  /** Metres from the axle to where the rope leaves the station, and the rope's height over the platform. */
  deep: number;
  rope: number;
  ground(x: number, z: number): number;
}

export function endOf(lift: LiftLine, top: boolean): End {
  const at = top ? lift.top : lift.bottom;
  const p = lift.at(at.wheel);
  const heading = Math.atan2(p.tx, p.tz) + (top ? Math.PI : 0);
  const way = top ? -1 : 1;
  return {
    lift, at, top, x: p.x, z: p.z, heading, up: top ? 1 : -1,
    deep: Math.abs(at.mouth - at.wheel), rope: at.rope - at.floor,
    // Left of the way in is the line's right at the top, and its left at the bottom.
    ground: (x, z) => lift.groundAt(at.wheel + z * way, -x * way) - at.floor,
  };
}

/** A place in an end's frame, in the hill's. */
export function placeOf(end: End, x: number, z: number): Vec2 {
  const [s, c] = [Math.sin(end.heading), Math.cos(end.heading)];
  return { x: end.x + x * c + z * s, z: end.z - x * s + z * c };
}

const begin = (m: Shapes, end: End) => m.from(end.x, end.at.floor, end.z, end.heading);

/** A level heap of snow with sloping sides, from x0 to x1 and z0 to z1. */
function platform(m: Shapes, end: End, x0: number, x1: number, z0: number, z1: number): void {
  let low = 0;
  for (const x of [x0, (x0 + x1) / 2, x1]) for (const z of [z0, (z0 + z1) / 2, z1]) low = Math.min(low, end.ground(x, z));
  const down = -low + 0.4;
  const spread = down * 3;
  const ring = (by: number, y: number): P3[] => [[x0 - by, y, z0 - by], [x0 - by, y, z1 + by], [x1 + by, y, z1 + by], [x1 + by, y, z0 - by]];
  m.loft([ring(spread, -down), ring(0, 0.03)], () => SNOW);
}

/** The wheel the rope goes round: a rim, its spokes and its hub. */
function bullwheel(m: Shapes, radius: number, y: number): void {
  const n = 20;
  const r = radius - 0.06;
  for (let i = 0; i < n; i++) {
    const [a, b] = [(i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2];
    m.beam([Math.cos(a) * r, y, Math.sin(a) * r], [Math.cos(b) * r, y, Math.sin(b) * r], 0.16, 0.12, DARK);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    m.beam([Math.cos(a) * 0.25, y, Math.sin(a) * 0.25], [Math.cos(a) * (r - 0.05), y, Math.sin(a) * (r - 0.05)], 0.12, 0.1, STEEL);
  }
  m.tube([[0, y - 0.28, 0], [0, y + 0.28, 0]], 0.3, DARK, 10);
}

/** A row of tyres over each side of the rope, which carry what has let go of it through the station. */
function tyres(m: Shapes, end: End, y: number): void {
  const { half } = end.lift;
  for (const s of [1, -1]) {
    m.box(s * half, y + 0.36, end.deep / 2, 0.16, 0.12, end.deep, STEEL);
    for (let z = 0.6; z < end.deep - 0.3; z += 0.9) m.wheel(s * (half + 0.02), y + 0.2, z, 0.17, 0.1, DARK, 8);
  }
}

/** The lift's name on a board facing along the line, read from `z` outwards (`way` 1) or from behind (-1). */
function nameBoard(m: Shapes, end: End, y: number, z: number, way: 1 | -1, wide: number, high: number): void {
  const p = placeOf(end, 0, z);
  m.from(p.x, end.at.floor, p.z, end.heading + (way > 0 ? 0 : Math.PI));
  m.box(0, y, 0, wide, high, 0.1, TRIM);
  letter(m, end.lift.name, 0, y, 0.056, high * 0.52, wide - 0.5, CREAM);
  begin(m, end);
}

/** The operator's hut by night: the light in its windows. */
function hutLight(glow: Shapes, x: number, z: number): void {
  const toward = x > 0 ? -1 : 1;
  glow.box(x + toward * 1.13, 1.55, z, 0.03, 0.8, 1.9, ROOM);
  for (const s of [1, -1]) glow.box(x, 1.55, z + s * 1.33, 1.4, 0.8, 0.03, ROOM);
}

/** The operator's hut, its window towards the riders. */
function hut(m: Shapes, end: End, x: number, z: number): void {
  const base = Math.min(end.ground(x, z), 0) - 0.6;
  const toward = x > 0 ? -1 : 1;
  m.box(x, (base + 2.35) / 2, z, 2.2, 2.35 - base, 2.6, TIMBER);
  m.box(x + toward * 1.11, 1.55, z, 0.05, 0.9, 2, GLASS);
  for (const s of [1, -1]) m.box(x, 1.55, z + s * 1.31, 1.5, 0.9, 0.05, GLASS);
  m.roof(x, 2.35, z, 2.9, 3.3, 0.55, TIMBER);
}

/** The line a rider waits or gets off at, and a small board that says so. */
function loadLine(m: Shapes, end: End): void {
  const z = Math.abs(end.at.step - end.at.wheel);
  const x = end.up * end.lift.half;
  m.box(x, 0.05, z - 0.45, 2.6, 0.05, 0.12, RED);
  const p = placeOf(end, x + end.up * 2.1, z + 1.3);
  // Read by a rider coming to it: from behind the wheel at the bottom, off the lift at the top.
  m.from(p.x, end.at.floor, p.z, end.heading + (end.top ? 0 : Math.PI));
  m.tube([[0, -0.6, 0], [0, 1.3, 0]], 0.035, DARK, 6);
  m.box(0, 1.5, 0, 0.9, 0.5, 0.04, CREAM);
  letter(m, end.top ? 'UNLOAD' : 'LOAD', 0, 1.5, 0.026, 0.2, 0.74, RED);
  begin(m, end);
}

/** Lamps in a row under a station's roof, over each side of the rope. */
function rowOfLamps(glow: Shapes, end: End, y: number): void {
  for (const s of [1, -1])
    for (let z = 1.4; z < end.deep - 0.6; z += 3.2) glow.box(s * (end.lift.half + 0.55), y, z, 0.22, 0.05, 1.5, LAMP);
}

/** A detachable chair's: an arched shell on two legs over the wheel and the tyres. */
function shell(m: Shapes, end: End): void {
  const { half } = end.lift;
  const [back, front] = [-half - 1.1, end.deep + 0.6];
  const w = half + 1.15;
  const base = end.rope + 0.12;
  const arch = (z: number, grow: number): P3[] =>
    [[w, base, z], [w, base + 1.15, z], [w * 0.8, base + 1.85, z], [w * 0.4, base + 2.2, z], [-w * 0.4, base + 2.2, z], [-w * 0.8, base + 1.85, z], [-w, base + 1.15, z], [-w, base, z]]
      .map(([x, y]): P3 => [x * grow, base + (y - base) * grow, z]);
  // Its nose and tail draw in, and a dark band runs round the foot. Snow lies on top.
  m.loft([arch(front, 0.86), arch(front - 0.7, 1), arch(back + 1, 1), arch(back, 0.8)], (_, k) => (k >= 2 && k <= 4 ? SNOW : k === 7 ? DARK : k === 0 || k === 6 ? TRIM : SHELL), GLASS);
  for (let z = back + 3.2; z < front - 1.5; z += 2.6) for (const s of [1, -1]) m.box(s * (w + 0.01), base + 0.75, z, 0.04, 0.5, 1.5, GLASS);
  for (const z of [0.2, end.deep - 2.4]) {
    const foot = Math.min(0, end.ground(0, z)) - 1;
    m.tube([[0, foot, z], [0, 0.25, z]], 0.85, CONCRETE, 12);
    m.tube([[0, 0, z], [0, base + 0.2, z]], [0.5, 0.42], STEEL, 12);
    m.beam([-half - 0.6, base + 0.08, z], [half + 0.6, base + 0.08, z], 0.3, 0.3, STEEL);
  }
  nameBoard(m, end, base + 0.95, front + 0.02, 1, w * 1.35, 0.8);
  nameBoard(m, end, base + 0.9, back - 0.02, -1, w * 1.2, 0.75);
}

/** A fixed chair's: the wheel in the open on a mast, the motor over it under a small roof at the end that drives. */
function openWheel(m: Shapes, end: End): void {
  const { rope } = end;
  const foot = Math.min(0, end.ground(0, 0)) - 1;
  m.tube([[0, foot, 0], [0, 0.3, 0]], 0.8, CONCRETE, 12);
  m.tube([[0, 0, 0], [0, rope - 0.2, 0]], [0.48, 0.36], STEEL, 12);
  for (const s of [1, -1]) {
    m.beam([0, rope + 0.55, 0], [0, rope + 0.55, s * 3.4], 0.26, 0.3, STEEL);
    m.beam([s * 0.9, rope + 0.55, 1.2], [s * 0.9, rope + 0.55, -1.2], 0.2, 0.24, STEEL);
  }
  m.tube([[0, rope + 0.2, 0], [0, rope + 0.8, 0]], 0.34, DARK, 10);
  if (end.top) {
    m.box(0, rope + 0.95, 0, 2.4, 0.5, 2.6, SHELL, SNOW);
    return;
  }
  m.box(0, rope + 1.45, -0.2, 2.6, 1.5, 3.6, SHELL);
  for (const s of [1, -1]) m.box(s * 1.31, rope + 1.6, -0.2, 0.04, 0.5, 2.4, GLASS);
  m.roof(0, rope + 2.2, -0.2, 3.4, 4.4, 0.5, TRIM);
  nameBoard(m, end, rope + 1.35, 1.64, 1, 2.5, 0.6);
  nameBoard(m, end, rope + 1.35, -2.04, -1, 2.5, 0.6);
}

/** Whether two outlines are one building: where one lift ends and the next begins. */
export const sameHall = (a: readonly Vec2[] | undefined, b: readonly Vec2[] | undefined) =>
  !!a && !!b && a.length === b.length && Math.hypot(a[0].x - b[0].x, a[0].z - b[0].z) < 1;

/**
 * A gondola's hall, on its outline from the map or a plain one: a floor, posts with a low wall between them that is left
 * out where a cabin or a rider passes, and a flat roof under snow. It is open enough to see the cabins go round inside.
 */
function hall(m: Shapes, ends: readonly End[]): void {
  const [end] = ends;
  const { half } = end.lift;
  const w = half + 4.5;
  const mapped = end.at.outline;
  const ring: [number, number][] = mapped
    ? mapped.map((p) => {
        const [s, c] = [Math.sin(end.heading), Math.cos(end.heading)];
        const [dx, dz] = [p.x - end.x, p.z - end.z];
        return [dx * c - dz * s, dx * s + dz * c];
      })
    : [[w, -half - 2.5], [w, end.deep], [-w, end.deep], [-w, -half - 2.5]];
  if (ring.length > 3 && Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 0.1) ring.pop();
  const grounds = ring.map(([x, z]) => end.ground(x, z));
  const low = Math.min(0, ...grounds) - 1;
  const eave = end.rope + 1.5;
  m.slab(ring, low, 0.04, CONCRETE, paint('#8c8f93'));
  m.slab(ring, eave, eave + 0.75, TIMBER, TIMBER);
  m.slab(ring, eave + 0.75, eave + 1.15, SNOW);

  // Where the ropes come in, for each lift that ends here, in this one's frame.
  const ways = ends.flatMap((e) => [1, -1].map((s) => {
    const [a, b] = [placeOf(e, s * e.lift.half, 0), placeOf(e, s * e.lift.half, e.deep + 40)];
    const local = (p: Vec2): [number, number] => {
      const [sn, c] = [Math.sin(end.heading), Math.cos(end.heading)];
      return [(p.x - end.x) * c - (p.z - end.z) * sn, (p.x - end.x) * sn + (p.z - end.z) * c];
    };
    return [local(a), local(b)] as const;
  }));
  const clearOf = (x: number, z: number) =>
    Math.min(...ways.map(([a, b]) => {
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
      return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
    }));
  const middle = [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long < 0.5) return;
    const bays = Math.max(1, Math.round(long / 4.5));
    // Posts stand just inside the edge.
    const inset = (p: readonly number[]): [number, number] => {
      const d = Math.hypot(middle[0] - p[0], middle[1] - p[1]) || 1;
      return [p[0] + ((middle[0] - p[0]) / d) * 0.3, p[1] + ((middle[1] - p[1]) / d) * 0.3];
    };
    const at = (t: number) => inset([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    for (let k = 0; k < bays; k++) {
      const [p, q] = [at(k / bays), at((k + 1) / bays)];
      const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      if (clearOf(p[0], p[1]) > 1.6) m.box(p[0], eave / 2, p[1], 0.34, eave, 0.34, TIMBER);
      // A doorway in the middle of each long side.
      if (clearOf(mid[0], mid[1]) < 2.6 || (bays > 2 && k === Math.floor(bays / 2))) continue;
      m.beam([p[0], 0.5, p[1]], [q[0], 0.5, q[1]], 0.16, 1, TRIM);
      m.beam([p[0], eave - 0.35, p[1]], [q[0], eave - 0.35, q[1]], 0.12, 0.7, GLASS);
    }
  });
}

/** What stands under a hall's roof at one lift's end: the wheel, the tyres and the machine over it. */
function works(m: Shapes, end: End): void {
  const { half } = end.lift;
  bullwheel(m, half, end.rope);
  tyres(m, end, end.rope);
  m.box(0, end.rope + 0.75, 0.4, 2.4, 0.9, 4.2, SHELL);
  m.tube([[0, 0, 0], [0, end.rope + 0.4, 0]], [0.5, 0.4], STEEL, 12);
  m.tube([[0, 0, end.deep - 2.5], [0, end.rope + 0.4, end.deep - 2.5]], 0.32, STEEL, 12);
  m.box(0, end.rope + 0.42, end.deep / 2, 0.4, 0.3, end.deep, STEEL);
  nameBoard(m, end, end.rope + 1.95, end.deep + 0.12, 1, 8, 1.1);
  // The operator's desk stands between the ropes.
  m.box(0, 0.6, 5.5, 1.2, 1.1, 0.7, TRIM);
  m.box(0, 1.35, 5.5, 1, 0.4, 0.1, DARK);
  m.box(end.up * half, 0.07, Math.abs(end.at.step - end.at.wheel), 2.4, 0.05, 0.12, ORANGE);
}

/** A drag lift's: one wheel on a mast, the motor beside it at the bottom, and a hut. */
function dragEnd(m: Shapes, end: End): void {
  const { lift, rope } = end;
  bullwheel(m, lift.half, rope);
  const foot = end.ground(0, 0) - 0.8;
  m.tube([[0, foot, 0], [0, rope + 0.35, 0]], [0.24, 0.18], STEEL, 10);
  m.beam([0, rope + 0.28, 0], [0, foot + 0.6, -3.2], 0.12, 0.12, STEEL);
  m.box(0, foot + 0.8, -3.2, 1, 1, 1, CONCRETE, SNOW);
  if (!end.top) m.box(0, rope + 0.6, 0, 0.9, 0.5, 1.5, SHELL, SNOW);
  nameBoard(m, end, rope + 1.15, 0, end.top ? -1 : 1, 2.6, 0.5);
}

/** A belt to stand on, its edges, and for the longer one a low cover of hoops and panels, open at the side away from the line. */
export function buildCarpet(m: Shapes, lift: LiftLine): void {
  const step = 3;
  const n = Math.max(1, Math.round(lift.lengthM / step));
  const point = (i: number, right: number, over: number): P3 => {
    const s = (i / n) * lift.lengthM;
    const p = lift.at(s, right);
    return [p.x, lift.groundAt(s) + over, p.z];
  };
  m.from(0, 0, 0);
  for (let i = 0; i < n; i++) {
    const across = (right: number, w: number, low: number, high: number, colour: typeof BELT) => {
      const ring = (k: number): P3[] => [point(k, right + w, low), point(k, right + w, high), point(k, right - w, high), point(k, right - w, low)];
      m.loft([ring(i), ring(i + 1)], () => colour);
    };
    across(0, 0.36, -0.2, 0.1, BELT);
    for (const s of [1, -1]) across(s * 0.52, 0.16, -0.3, 0.15, STEEL);
    const cleat = (t: number): [P3, P3] => {
      const mix = (right: number): P3 => {
        const [a, b] = [point(i, right, 0.105), point(i + 1, right, 0.105)];
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      };
      return [mix(-0.34), mix(0.34)];
    };
    for (const t of [0.25, 0.75]) m.beam(...cleat(t), 0.05, 0.015, STEEL);
    if (!lift.covered || i === 0 || i === n - 1) continue;
    const hoop = (k: number): P3[] => [point(k, 1.15, -0.2), point(k, 1.1, 1.7), point(k, 0.55, 2.35), point(k, -0.55, 2.35), point(k, -1.1, 1.7), point(k, -1.15, -0.2)];
    const [a, b] = [hoop(i), hoop(i + 1)];
    for (let k = 0; k + 1 < a.length; k++) m.beam(a[k], a[k + 1], 0.07, 0.07, STEEL);
    // Thin panels with a face on each side, over the top and down one side; the other is a rail.
    for (const k of [0, 1, 2, 3]) {
      const panel = k === 2 ? PALE : COVER;
      const lower = k === 0 ? ([0.45, 1] as const) : ([0, 1] as const);
      const mix = (p: P3, q: P3, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      const corners: P3[] = [mix(a[k], a[k + 1], lower[0]), mix(b[k], b[k + 1], lower[0]), b[k + 1], a[k + 1]];
      m.face(corners, panel).face([...corners].reverse(), panel);
    }
    m.beam(point(i, -1.14, 0.95), point(i + 1, -1.14, 0.95), 0.05, 0.05, STEEL);
  }
  for (const top of [false, true]) {
    const end = endOf(lift, top);
    begin(m, end);
    m.box(0, 0.02, -0.5, 1.5, 0.5, 1.4, DARK, STEEL);
    m.box(1.15, 0.5, -0.4, 0.5, 1.2, 0.6, TRIM, SNOW);
  }
}

/**
 * Both ends of every lift with a rope; a hall two lifts share is built once. `roomFor` says whether a hut may stand at a
 * place. `glow` is given what is lit there by night, as solids of their own.
 */
export function buildTerminals(m: Shapes, lifts: readonly LiftLine[], roomFor: (p: Vec2) => boolean, glow = new Shapes()): void {
  const ends = lifts.filter((lift) => lift.kind !== 'carpet').flatMap((lift) => [endOf(lift, false), endOf(lift, true)]);
  const halls: End[][] = [];
  for (const end of ends) {
    const { lift, deep } = end;
    const { half } = lift;
    begin(m, end);
    begin(glow, end);
    if (lift.kind === 'gondola') {
      rowOfLamps(glow, end, end.rope + 1.44);
      const shared = halls.find(([other]) => sameHall(other.at.outline, end.at.outline));
      if (shared) shared.push(end);
      else halls.push([end]);
      works(m, end);
      continue;
    }
    // Beside the wheel if there is room, else further out or back, on the side going up first.
    const hutAt = [[4.3, 1.5], [4.3, -3], [7, 1.5], [7, -4], [10, -2]]
      .flatMap(([out, z]) => [end.up, -end.up].map((s) => [s * (half + out), z]))
      .find(([x, z]) => roomFor(placeOf(end, x, z)));
    if (lift.kind === 'drag') {
      dragEnd(m, end);
      glow.box(0, end.rope + 0.12, 0.55, 0.5, 0.14, 0.3, LAMP);
    } else {
      platform(m, end, -half - 2, half + 2, -half - 1.5, Math.max(6, Math.min(deep, 9)));
      bullwheel(m, half, end.rope);
      if (lift.detachable) {
        tyres(m, end, end.rope);
        shell(m, end);
        rowOfLamps(glow, end, end.rope + 0.09);
      } else {
        openWheel(m, end);
        glow.box(0, end.rope + 0.66, 1.75, 0.6, 0.14, 0.3, LAMP);
      }
      loadLine(m, end);
    }
    if (hutAt) {
      hut(m, end, hutAt[0], hutAt[1]);
      hutLight(glow, hutAt[0], hutAt[1]);
    }
  }
  for (const group of halls) {
    begin(m, group[0]);
    hall(m, group);
  }
}
