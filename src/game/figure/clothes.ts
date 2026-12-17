/**
 * The rider's jacket, trousers and neck gaiter: one skin that bends with the bones.
 *
 * The cloth is a net of quads laid out as a tailor would, rings round the trunk, the sleeves and the
 * legs, joined at the armholes and the crotch, and drawn onto a body given as distance fields. So the
 * hem, cuffs, zip and pack straps run along the net and stay crisp, and creases lie across the limbs.
 *
 * The body's shapes follow Cold Smoke's procedural figure (src/08_skier.js `buildBody`), recut for this
 * rider; Copyright (c) 2026 Huisky, MIT licence: see NOTICE.md. The net, the creases and the weights are new.
 */

import { rgb, type Cloth } from './palette';
import { capsule, ellipsoid, ovalTube, smax, smin, type Field, type P3 } from './sdf';
import { BIND_JOINTS, BONE, BONES, clamp, LEN, mix, smooth } from './skeleton';

/** Creases that deepen as a joint bends. */
export const CREASE = { elbow: 0, knee: 2, hip: 4, waist: 6 } as const;
export const CREASES = 7;

export interface Clothes {
  /** Vertices that are worked out; the rest repeat one of them in another colour. */
  own: number;
  count: number;
  positions: Float32Array;
  normals: Float32Array;
  /** Linear red, green and blue. */
  colors: Float32Array;
  indices: Uint32Array;
  /** Four bones and their shares for each of the `own` vertices. */
  bones: Uint8Array;
  shares: Float32Array;
  /** Which crease a vertex is part of, and how far it moves out of the cloth when the joint is fully bent, metres. */
  crease: Uint8Array;
  creaseM: Float32Array;
  /** For each vertex past `own`, the one it repeats. */
  repeats: Uint32Array;
}

const TAU = Math.PI * 2;
const p3 = (v: { x: number; y: number; z: number }): P3 => [v.x, v.y, v.z];
const add = (a: P3, b: P3, k = 1): P3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: P3): P3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const lerp3 = (a: P3, b: P3, t: number): P3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

const SHOULDER = BIND_JOINTS.shoulders.map(p3);
const ELBOW = BIND_JOINTS.elbows.map(({ joint }) => p3(joint));
const WRIST = BIND_JOINTS.wrists.map(p3);
const HIP = BIND_JOINTS.hips.map(p3);
const KNEE = BIND_JOINTS.knees.map(({ joint }) => p3(joint));
const ANKLE = BIND_JOINTS.ankles.map(p3);

// ---- the body under the cloth ----

const sleeveTop = SHOULDER.map((s, i) => lerp3(s, ELBOW[i], 0.12));
const thighTop = add(HIP[0], unit(sub(KNEE[0], HIP[0])), 0.16);
const trunk: Field = (x, y, z) => {
  let d = ovalTube(x, y, z + 0.012, 0.84, 1.03, 0.196, 0.158, 0.178, 0.138);
  // The skirt hangs over the tops of the thighs.
  d = smin(d, capsule(Math.abs(x), y, z, HIP[0], thighTop, 0.12, 0.116), 0.05);
  d = smin(d, ovalTube(x, y, z + 0.006, 1.04, 1.25, 0.168, 0.13, 0.178, 0.134), 0.06);
  d = smin(d, ovalTube(x, y, z + 0.008, 1.25, 1.4, 0.182, 0.136, 0.165, 0.112), 0.06);
  const ax = Math.abs(x);
  d = smin(d, capsule(ax, y, z, [0, 1.438, -0.01], [0.162, 1.428, -0.012], 0.078, 0.062), 0.06);
  d = smin(d, ellipsoid(x, y, z, [0, 1.462, -0.022], [0.14, 0.062, 0.082]), 0.05);
  d = smin(d, ellipsoid(x, y, z, [0, 1.3, 0.05], [0.14, 0.1, 0.095]), 0.06);
  // The hood, rolled flat behind the collar.
  return smin(d, ellipsoid(x, y, z, [0, 1.455, -0.095], [0.105, 0.05, 0.04]), 0.04);
};
const sleeve = (i: number): Field => (x, y, z) =>
  smin(capsule(x, y, z, sleeveTop[i], ELBOW[i], 0.067, 0.057), capsule(x, y, z, ELBOW[i], WRIST[i], 0.056, 0.05), 0.02);
const sleeves = [sleeve(0), sleeve(1)];
const jacket: Field = (x, y, z) => smin(trunk(x, y, z), sleeves[x > 0 ? 0 : 1](x, y, z), 0.05);

const seat: Field = (x, y, z) => {
  const d = smin(
    ellipsoid(x, y, z, [0, 0.965, 0], [0.168, 0.13, 0.118]),
    ellipsoid(Math.abs(x), y, z, [0.07, 0.915, -0.035], [0.09, 0.095, 0.085]),
    0.07,
  );
  return d;
};
const leg = (i: number): Field => {
  const side = i ? -1 : 1;
  const thighMid = add(lerp3(HIP[i], KNEE[i], 0.5), [0, 0, 0.014]);
  const calf = add(lerp3(KNEE[i], ANKLE[i], 0.36), [0, 0, -0.014]);
  const kneecap = add(KNEE[i], [0, 0, 0.026]);
  return (x, y, z) => {
    let d = smin(capsule(x, y, z, HIP[i], thighMid, 0.104, 0.096), capsule(x, y, z, thighMid, KNEE[i], 0.096, 0.077), 0.04);
    d = smin(d, capsule(x, y, z, kneecap, kneecap.map((v, k) => v + (k === 1 ? 0.01 : 0)) as unknown as P3, 0.056, 0.056), 0.05);
    d = smin(d, smin(capsule(x, y, z, KNEE[i], calf, 0.077, 0.081), capsule(x, y, z, calf, ANKLE[i], 0.081, 0.094), 0.04), 0.04);
    d = smin(d, seat(x, y, z), 0.05);
    // Each leg keeps to its own side.
    return smax(d, 0.003 - side * x, 0.01);
  };
};
const legs = [leg(0), leg(1)];
/** Everything, for how much light reaches a place. */
const whole: Field = (x, y, z) => Math.min(jacket(x, y, z), legs[x > 0 ? 0 : 1](x, y, z));

function slope(f: Field, p: P3): P3 {
  const e = 0.004;
  const a = f(p[0] + e, p[1] - e, p[2] - e);
  const b = f(p[0] - e, p[1] - e, p[2] + e);
  const c = f(p[0] - e, p[1] + e, p[2] - e);
  const d = f(p[0] + e, p[1] + e, p[2] + e);
  return unit([a - b - c + d, -a - b + c + d, -a + b - c + d]);
}

/** From `from` along `way` to where the field's surface is last left. */
function outTo(f: Field, from: P3, way: P3, start = 0.01): P3 {
  let r = start;
  for (let i = 0; i < 40; i++) {
    const d = f(from[0] + way[0] * r, from[1] + way[1] * r, from[2] + way[2] * r);
    if (d > -4e-4) break;
    r -= d * 0.9;
  }
  return add(from, way, r);
}

function ontoSurface(f: Field, p: P3): P3 {
  for (let i = 0; i < 3; i++) {
    const d = f(p[0], p[1], p[2]);
    if (Math.abs(d) < 3e-4) break;
    p = add(p, slope(f, p), -d * 0.95);
  }
  return p;
}

// ---- the net ----

/** What a vertex belongs to, for its weights and creases. */
interface Knot {
  p: P3;
  part: 'trunk' | 'sleeve' | 'seat' | 'leg' | 'neck';
  side: 0 | 1;
  /** Round the part: 0 in front, towards the rider's left. */
  angle: number;
  /** Metres down the limb from its root; how far the limb is its own here, 0 to 1. */
  along: number;
  own: number;
  /** How much the cloth stands out from the body here. */
  lift: number;
  shade: number;
  soft: boolean;
}

class Net {
  readonly knots: Knot[] = [];
  readonly quads: { corners: [number, number, number, number]; cloth: Cloth }[] = [];

  knot(p: P3, part: Knot['part'], side: 0 | 1, angle: number, along = 0, own = 0): number {
    this.knots.push({ p, part, side, angle, along, own, lift: 0, shade: 1, soft: false });
    return this.knots.length - 1;
  }

  quad(a: number, b: number, c: number, d: number, cloth: Cloth): void {
    this.quads.push({ corners: [a, b, c, d], cloth });
  }

  /** Drops the knots no cloth is tied to (the trunk's, inside an armhole). Returns how many of the first `n` are left. */
  tidy(n: number): number {
    const used = new Set(this.quads.flatMap(({ corners }) => corners));
    const place = new Map<number, number>();
    const kept = this.knots.filter((_, i) => used.has(i) && place.set(i, place.size));
    this.knots.splice(0, this.knots.length, ...kept);
    for (const quad of this.quads) quad.corners = quad.corners.map((k) => place.get(k)!) as typeof quad.corners;
    return [...place.keys()].filter((i) => i < n).length;
  }
}

/** Angles round the trunk from the zip to the spine: the zip, the strap's edges and the armhole lie on them. */
const HALF = [0, 0.07, 0.2, 0.34, 0.46, 0.57, 0.69, 0.81, 0.9, 0.99, 1.16, 1.33, 1.49, 1.65, 1.81, 1.98, 2.15, 2.29, 2.43, 2.55, 2.67, 2.79, 2.95];
const ROUND = [...HALF, Math.PI, ...HALF.slice(1).reverse().map((a) => TAU - a)];
const N = ROUND.length;
const ARM_FROM = 9;
const ARM_TO = 16;
const STRAP_IN = 5;
const STRAP_OUT = 7;
const STRAP_BACK = 18;
const STRAP_BACK_END = 20;

const CORE: P3 = [0, 1.36, -0.012];

function cutJacket(net: Net): void {
  type Ring = number[];
  const rings: Ring[] = [];
  const labels: string[] = [];
  const ring = (label: string, place: (a: number) => P3) => {
    rings.push(ROUND.map((a) => net.knot(place(a), 'trunk', a <= Math.PI ? 0 : 1, a)));
    labels.push(label);
  };
  const level = (a: number, y: number, out = 0): P3 => {
    const way: P3 = [Math.sin(a), 0, Math.cos(a)];
    const p = outTo(trunk, [0, y, -0.012], way, 0.06);
    return add(p, way, out);
  };
  /** The hem dips a little behind. */
  const hem = (a: number) => 0.872 - 0.035 * smooth(0.3, 1, -Math.cos(a));
  ring('lining', (a) => level(a, hem(a) + 0.05, -0.028));
  ring('lining', (a) => level(a, hem(a) + 0.004, -0.016));
  const LOW = 18;
  for (let i = 0; i <= LOW; i++) {
    const t = i / LOW;
    ring(i < 2 ? 'hem' : 'body', (a) => {
      const bottom = hem(a);
      const y = i < 3 ? bottom + 0.016 * i : mix(bottom + 0.032, 1.275, (i - 2) / (LOW - 2));
      return level(a, y, 0.006 * (1 - smooth(0, 0.16, t)) + (i === 0 ? -0.004 : 0));
    });
  }
  const armLow = rings.length - 1;
  for (const y of [1.305, 1.335, 1.362]) ring('chest', (a) => level(a, y));
  for (const up of [0.17, 0.34, 0.51, 0.67, 0.81, 0.95, 1.08]) {
    ring('yoke', (a) => outTo(trunk, CORE, [Math.sin(a) * Math.cos(up), Math.sin(up), Math.cos(a) * Math.cos(up)], 0.06));
  }
  const armHigh = armLow + 7;
  // The collar stands up round the neck, open a little in front, and turns in.
  const round = (a: number, y: number, r: number): P3 => [Math.sin(a) * r * 0.98, y + 0.012 * Math.cos(a) * -1, Math.cos(a) * r * 1.08 + (y - 1.5) * 0.22 - 0.004];
  ring('collar', (a) => round(a, 1.512, 0.088));
  ring('collar', (a) => round(a, 1.54, 0.085));
  ring('collar', (a) => round(a, 1.566, 0.083));
  ring('collarEdge', (a) => round(a, 1.572, 0.076));
  ring('lining', (a) => round(a, 1.555, 0.069));
  ring('lining', (a) => round(a, 1.52, 0.066));

  const inArmhole = (r: number, c: number) => {
    const half = c < N / 2 ? c : N - 1 - c;
    return r >= armLow && r < armHigh && half >= ARM_FROM && half < ARM_TO;
  };
  const strapped = (r: number, half: number) => {
    if (r < 10 || r > armHigh) return false;
    if (half >= STRAP_IN && half < STRAP_OUT) return true;
    if (r >= armHigh && half >= STRAP_OUT && half < STRAP_BACK_END) return true;
    return r >= armLow - 2 && half >= STRAP_BACK && half < STRAP_BACK_END;
  };
  for (let r = 0; r + 1 < rings.length; r++) {
    for (let c = 0; c < N; c++) {
      if (inArmhole(r, c)) continue;
      const half = c < N / 2 ? c : N - 1 - c;
      const label = labels[r];
      let cloth: Cloth = 'jacket';
      if (label === 'lining' || label === 'collarEdge') cloth = 'trim';
      else if (label === 'hem') cloth = 'trim';
      else if (label === 'collar') cloth = half === 0 ? 'zip' : 'trim';
      else if (r === 9) cloth = half < 2 ? 'buckle' : 'webbing';
      else if (half === 0) cloth = 'zip';
      else if (strapped(r, half)) cloth = 'webbing';
      // The chest strap joins the two in front; the hip belt goes round above the hem.
      else if (r === armLow && half < STRAP_IN) cloth = 'webbing';
      else if (r === armLow + 2 && half < ARM_FROM) cloth = 'trim';
      const c1 = (c + 1) % N;
      net.quad(rings[r][c], rings[r][c1], rings[r + 1][c1], rings[r + 1][c], cloth);
      if (cloth === 'webbing') {
        for (const k of [rings[r][c], rings[r][c1], rings[r + 1][c1], rings[r + 1][c]]) net.knots[k].lift = 0.007;
      }
    }
  }
  // A storm flap along the zip, and a pocket on each side.
  for (let r = 4; r < rings.length - 3; r++) {
    for (const c of [1, N - 1]) net.knots[rings[r][c]].lift += 0.004;
    net.knots[rings[r][0]].lift -= 0.001;
  }
  cutSleeves(net, rings, armLow, armHigh);
}

/** Down a limb of two bones: where its middle is, which way it runs, and the way towards its front. */
function axisOf(root: P3, joint: P3, end: P3, front: P3) {
  const l0 = Math.hypot(...sub(joint, root));
  const d0 = unit(sub(joint, root));
  const d1 = unit(sub(end, joint));
  return (s: number) => {
    const t = smooth(l0 - 0.07, l0 + 0.07, s);
    const p = s < l0 ? add(root, d0, s) : add(joint, d1, s - l0);
    const way = unit(lerp3(d0, d1, t));
    const ahead = unit(add(front, way, -dot(front, way)));
    return { p, way, ahead, left: cross(ahead, way) };
  };
}

/** Rings from a loop of the trunk's knots down a limb. `angles` are the loop's own; they even out down the limb. */
function limb(
  net: Net, part: 'sleeve' | 'leg', side: 0 | 1, loop: number[], stations: number[], axis: ReturnType<typeof axisOf>, field: Field,
  cloth: (ring: number, k: number) => Cloth, blendTo: number, thick: (s: number, a: number) => number,
): number[][] {
  const M = loop.length;
  const first = axis(stations[0]);
  const raw = loop.map((k) => {
    const d = sub(net.knots[k].p, first.p);
    return Math.atan2(dot(d, first.left), dot(d, first.ahead));
  });
  // Unwound, so they run one way round.
  for (let k = 1; k < M; k++) while (raw[k] - raw[k - 1] > Math.PI) raw[k] -= TAU;
  for (let k = 1; k < M; k++) while (raw[k] - raw[k - 1] < -Math.PI) raw[k] += TAU;
  const sign = Math.sign(raw[M - 1] - raw[0]);
  const mean = raw.reduce((sum, a, k) => sum + a - (sign * TAU * k) / M, 0) / M;
  const out: number[][] = [];
  let above = loop;
  stations.forEach((s, j) => {
    const { p, ahead, left } = axis(s);
    const even = smooth(0, blendTo * 1.6, s);
    const here = loop.map((from, k) => {
      const a = mix(raw[k], mean + (sign * TAU * k) / M, even);
      const way = add([ahead[0] * Math.cos(a), ahead[1] * Math.cos(a), ahead[2] * Math.cos(a)], left, Math.sin(a));
      const round = add(outTo(field, p, unit(way), 0.02), unit(way), thick(s, a));
      const t = smooth(0, blendTo, s);
      const place = t < 1 ? lerp3(add(net.knots[from].p, sub(p, first.p)), round, t) : round;
      const knot = net.knot(place, part, side, a, s, smooth(0, 0.06, s - stations[0]));
      net.knots[knot].soft = s < blendTo;
      return knot;
    });
    for (let k = 0; k < M; k++) {
      const k1 = (k + 1) % M;
      net.quad(above[k], above[k1], here[k1], here[k], cloth(j, k));
    }
    out.push(here);
    above = here;
  });
  return out;
}

const spread = (from: number, to: number, n: number) => Array.from({ length: n }, (_, i) => mix(from, to, (i + 1) / n));

function cutSleeves(net: Net, rings: number[][], low: number, high: number): void {
  for (const side of [0, 1] as const) {
    const col = (half: number) => (side ? (N - half) % N : half);
    const loop: number[] = [];
    for (let h = ARM_FROM; h < ARM_TO; h++) loop.push(rings[low][col(h)]);
    for (let r = low; r < high; r++) loop.push(rings[r][col(ARM_TO)]);
    for (let h = ARM_TO; h > ARM_FROM; h--) loop.push(rings[high][col(h)]);
    for (let r = high; r > low; r--) loop.push(rings[r][col(ARM_FROM)]);
    for (const k of loop) net.knots[k].soft = true;
    const total = LEN.upperArm + LEN.foreArm;
    const cuff = total - 0.045;
    const stations = [
      ...spread(0.03, 0.2, 8), ...spread(0.2, 0.4, 16), ...spread(0.4, cuff, 7), cuff + 0.004, total - 0.012, total - 0.002,
    ];
    const axis = axisOf(SHOULDER[side], ELBOW[side], WRIST[side], [0, 0, 1]);
    const thick = (s: number) => (s > cuff + 0.001 ? (s > total - 0.005 ? 0 : 0.0045) : 0.004 * smooth(0.42, cuff, s));
    const trimFrom = stations.length - 2;
    const out = limb(net, 'sleeve', side, loop, stations, axis, sleeves[side], (j) => (j >= trimFrom ? 'trim' : 'jacket'), 0.11, thick);
    // The cuff turns in round the wrist.
    close(net, out[out.length - 1], axis(total - 0.02).p, [0.82, 0.7], 'trim', [0, 0.016], axis(total).way);
  }
}

/** Turns an edge in: rings shrunk towards the middle of the limb and pushed back up it. */
function close(net: Net, edge: number[], middle: P3, sizes: number[], cloth: Cloth, back: number[], way: P3): void {
  let above = edge;
  sizes.forEach((size, j) => {
    const here = edge.map((k) => {
      const from = net.knots[k];
      const knot = net.knot(add(lerp3(middle, from.p, size), way, -back[j]), from.part, from.side, from.angle, from.along, 1);
      net.knots[knot].shade = 0.5;
      return knot;
    });
    for (let k = 0; k < edge.length; k++) {
      const k1 = (k + 1) % edge.length;
      net.quad(above[k], above[k1], here[k1], here[k], cloth);
    }
    above = here;
  });
}

function cutTrousers(net: Net): void {
  const angles: number[] = [];
  const M = 24;
  for (let i = 0; i < M * 2; i++) angles.push((i / (M * 2)) * TAU);
  const both: Field = (x, y, z) => legs[x >= 0 ? 0 : 1](Math.abs(x) < 0.02 ? Math.sign(x || 1) * 0.02 : x, y, z);
  const rings = [1.05, 1.01, 0.975, 0.945, 0.918, 0.895].map((y) =>
    angles.map((a) => {
      const way: P3 = [Math.sin(a), 0, Math.cos(a)];
      const p = outTo(both, [0, y, -0.005], way, 0.05);
      return net.knot(Math.abs(way[0]) < 1e-6 ? [0, p[1], p[2]] : p, 'seat', a <= Math.PI ? 0 : 1, a);
    }),
  );
  for (let r = 0; r + 1 < rings.length; r++)
    for (let c = 0; c < M * 2; c++) {
      const c1 = (c + 1) % (M * 2);
      net.quad(rings[r + 1][c], rings[r + 1][c1], rings[r][c1], rings[r][c], 'trousers');
    }
  const last = rings[rings.length - 1];
  const from = net.knots[last[0]].p;
  const to = net.knots[last[M]].p;
  const crotch = spread(0, 1, 6).slice(0, 5).map((t) =>
    net.knot([0, 0.895 - 0.04 * Math.sin(Math.PI * t), mix(from[2], to[2], t)], 'seat', 0, t * Math.PI));
  for (const side of [0, 1] as const) {
    const outer = Array.from({ length: M + 1 }, (_, i) => last[side ? (M * 2 - i) % (M * 2) : i]);
    const loop = [...outer, ...[...crotch].reverse()];
    for (const k of loop) net.knots[k].soft = true;
    const total = LEN.thigh + LEN.shin - 0.05;
    const stations = [...spread(0.055, 0.31, 11), ...spread(0.31, 0.56, 18), ...spread(0.56, total - 0.035, 9), total - 0.016, total];
    const axis = axisOf(HIP[side], KNEE[side], ANKLE[side], [0, 0, 1]);
    const inner = (k: number) => k > M + 1;
    const out = limb(
      net, 'leg', side, loop, stations, axis, legs[side],
      // A darker patch inside the ankle, where skis and boots rub, and a darker hem.
      (j, k) => (j >= stations.length - 2 || (j >= stations.length - 8 && inner(k)) ? 'trousersDark' : 'trousers'),
      0.13, (s, a) => 0.006 * smooth(total - 0.12, total, s) * (0.6 + 0.4 * Math.cos(a)),
    );
    close(net, out[out.length - 1], axis(total).p, [0.88, 0.8], 'trousersDark', [0.004, 0.05], axis(total).way);
  }
}

function cutGaiter(net: Net): void {
  const M = 18;
  let above: number[] | null = null;
  for (const [y, r] of [[1.47, 0.07], [1.51, 0.064], [1.545, 0.062], [1.58, 0.062], [1.615, 0.064]]) {
    const here = Array.from({ length: M }, (_, k) => {
      const a = (k / M) * TAU;
      return net.knot([Math.sin(a) * r * 0.95, y, Math.cos(a) * r + (y - 1.49) * 0.16], 'neck', a <= Math.PI ? 0 : 1, a);
    });
    if (above) for (let k = 0; k < M; k++) net.quad(above[k], above[(k + 1) % M], here[(k + 1) % M], here[k], 'gaiter');
    above = here;
  }
}

// ---- how it moves ----

/** How much each bone carries a knot. */
function carry(k: Knot, w: Float32Array): void {
  const [x, y, z] = k.p;
  const s = k.side;
  if (k.part === 'neck') {
    const t = smooth(1.5, 1.6, y);
    w[BONE.chest] = 1 - t;
    w[BONE.neck] = t * 0.6;
    w[BONE.head] = t * 0.4;
    return;
  }
  if (k.part === 'trunk' || k.part === 'sleeve') {
    const chest = smooth(1.12, 1.32, y);
    const low = 1 - smooth(1.02, 1.17, y);
    const body = [low, (1 - low) * (1 - chest), chest];
    const toSide = (left: number) => smooth(-0.11, 0.11, left ? x : -x);
    // In front and at the sides the skirt lies on the thighs and lifts with them.
    const skirt = k.part === 'trunk' ? smooth(1.04, 0.87, y) * smooth(-0.09, 0.05, z) * 0.85 : 0;
    const collar = k.part === 'trunk' ? smooth(1.52, 1.58, y) * 0.55 : 0;
    const from = sub(k.p, SHOULDER[s]);
    const d = Math.hypot(...from);
    const u = dot(from, unit(sub(ELBOW[s], SHOULDER[s])));
    const ownArm = k.part === 'sleeve' ? k.own : 0;
    const l = LEN.upperArm;
    const lower = k.part === 'sleeve' ? smooth(l + 0.005, l + 0.085, k.along) : 0;
    const joint = k.part === 'sleeve' ? smooth(l - 0.085, l - 0.005, k.along) * (1 - lower) : 0;
    const upper = Math.max(0, smooth(0.0, 0.14, u) * ownArm);
    const cap = mix(smooth(0.19, 0.06, d), 1, ownArm) * 0.85;
    const arm = Math.max(upper, 0);
    const shoulder = cap * (1 - arm);
    const trunkShare = Math.max(0, 1 - arm - shoulder);
    w[BONE.pelvis] = body[0] * trunkShare * (1 - skirt);
    w[BONE.hip] = body[0] * trunkShare * skirt * toSide(1);
    w[BONE.hip + 1] = body[0] * trunkShare * skirt * toSide(0);
    w[BONE.spine] = body[1] * trunkShare;
    w[BONE.chest] = body[2] * trunkShare * (1 - collar);
    w[BONE.neck] = body[2] * trunkShare * collar;
    w[BONE.shoulder + s] = shoulder;
    w[BONE.upperArm + s] = arm * (1 - joint - lower);
    w[BONE.elbow + s] = arm * joint;
    w[BONE.foreArm + s] = arm * lower;
    return;
  }
  // Trousers: the seat hangs on the pelvis and both hips, half and half down the middle.
  const left = smooth(-0.1, 0.1, x);
  const behind = smooth(0.02, -0.08, z);
  const hold = smooth(0.87, 1.0, y) * (1 - 0.35 * behind) + 0.25 * behind * smooth(0.84, 0.9, y);
  if (k.part === 'seat') {
    w[BONE.pelvis] = clamp(hold, 0, 1);
    w[BONE.hip] = (1 - clamp(hold, 0, 1)) * left;
    w[BONE.hip + 1] = (1 - clamp(hold, 0, 1)) * (1 - left);
    return;
  }
  const l = LEN.thigh;
  const thigh = smooth(0.05, 0.2, k.along);
  const shin = smooth(l + 0.005, l + 0.09, k.along);
  const knee = smooth(l - 0.1, l - 0.005, k.along) * (1 - shin);
  const top = 1 - thigh;
  const pelvis = top * clamp(hold, 0, 1);
  const share = s ? 1 - left : left;
  const own = mix(share, 1, smooth(0.04, 0.12, k.along));
  w[BONE.pelvis] = pelvis;
  w[BONE.hip + s] = (top - pelvis) * own;
  w[BONE.hip + 1 - s] = (top - pelvis) * (1 - own);
  w[BONE.thigh + s] = thigh * (1 - knee - shin);
  w[BONE.knee + s] = thigh * knee;
  w[BONE.shin + s] = thigh * shin;
}

const wave = (v: number) => {
  const s = Math.sin(v);
  // Soft cloth: broad swells and narrow valleys.
  return s > 0 ? s : s * 0.7 - 0.3 * s * s;
};

/** Creases at a knot: which joint deepens them, how far they move it, and how far it stands out already. */
function creaseOf(k: Knot): { crease: number; metres: number; still: number } {
  const { along, angle } = k;
  if (k.part === 'sleeve') {
    const s = along - LEN.upperArm;
    const inside = (1 + Math.cos(angle)) / 2;
    const near = Math.exp(-((s / 0.085) ** 2));
    const stack = smooth(LEN.upperArm + 0.1, LEN.upperArm + 0.2, along) * (1 - smooth(LEN.upperArm + 0.2, LEN.upperArm + 0.215, along));
    return {
      crease: CREASE.elbow + k.side,
      metres: 0.0085 * near * (0.2 + 0.8 * inside) * wave((TAU * s) / 0.05 + 0.9 * Math.sin(angle * 2)),
      still: 0.0032 * stack * wave((TAU * along) / 0.036 + 1.1 * Math.sin(angle * 2 + 1)) +
        0.0022 * smooth(0.06, 0.16, along) * Math.sin(along * 31 + 2.2 * Math.sin(angle + 0.6)),
    };
  }
  if (k.part === 'leg') {
    const s = along - LEN.thigh;
    const behind = (1 - Math.cos(angle)) / 2;
    const near = Math.exp(-((s / 0.1) ** 2));
    const hip = Math.exp(-(((along - 0.07) / 0.06) ** 2)) * (1 - behind);
    const end = LEN.thigh + LEN.shin - 0.05;
    const stack = smooth(end - 0.2, end - 0.09, along) * (1 - smooth(end - 0.05, end - 0.02, along));
    const still = 0.0055 * stack * wave((TAU * along) / 0.058 + 1.4 * Math.sin(angle + 0.8)) +
      0.003 * Math.sin(along * 19 + 2.4 * Math.sin(angle * 2 + k.side)) * smooth(0.1, 0.2, along);
    if (hip > near) return { crease: CREASE.hip + k.side, metres: 0.008 * hip * wave((TAU * along) / 0.05 + Math.sin(angle * 2)), still };
    return {
      crease: CREASE.knee + k.side,
      metres: 0.011 * near * (0.12 + 0.88 * behind) * wave((TAU * s) / 0.062 + 0.9 * Math.sin(angle * 2)),
      still,
    };
  }
  if (k.part === 'trunk') {
    const [x, y, z] = k.p;
    const waist = Math.exp(-(((y - 1.1) / 0.085) ** 2));
    const front = smooth(-0.1, 0.1, z);
    const arm = smooth(0.2, 0.1, Math.hypot(Math.abs(x) - 0.185, y - 1.36, z - 0.05));
    return {
      crease: CREASE.waist,
      metres: 0.0075 * waist * (0.25 + 0.75 * front) * wave((TAU * y) / 0.062 + 1.6 * Math.sin(angle * 2 + 0.4)),
      still: y > 1.5 ? 0 : 0.0028 * waist * wave((TAU * y) / 0.075 + 1.2 * Math.sin(angle * 3)) +
        0.003 * arm * Math.sin(Math.abs(x) * 70 + y * 60) + 0.002 * Math.sin(y * 24 + 2 * Math.sin(angle * 2)),
    };
  }
  return { crease: CREASE.waist, metres: 0, still: k.part === 'neck' ? 0.0022 * wave(k.p[1] * 190 + Math.sin(angle * 2)) : 0 };
}

let cut: Clothes | null = null;

/** The clothes, cut once and kept. */
export function clothes(): Clothes {
  return (cut ??= cutClothes());
}

function cutClothes(): Clothes {
  const net = new Net();
  cutJacket(net);
  const jacketKnots = net.knots.length;
  cutTrousers(net);
  cutGaiter(net);
  const jacketEnd = net.tidy(jacketKnots);
  const { knots, quads } = net;
  const count = knots.length;

  const beside: number[][] = knots.map(() => []);
  for (const { corners: c } of quads)
    for (let i = 0; i < 4; i++) {
      const a = c[i];
      const b = c[(i + 1) % 4];
      if (!beside[a].includes(b)) beside[a].push(b);
      if (!beside[b].includes(a)) beside[b].push(a);
    }

  // Where a sleeve or a leg leaves the trunk the net is drawn smooth, and back onto the body each time.
  const around = new Set<number>();
  knots.forEach((k, i) => {
    if (!k.soft) return;
    around.add(i);
    for (const b of beside[i]) {
      around.add(b);
      for (const c of beside[b]) if (knots[c].part !== 'neck') around.add(c);
    }
  });
  const legSide = (k: Knot): Field => (k.p[0] >= 0 ? legs[0] : legs[1]);
  for (let pass = 0; pass < 9; pass++) {
    const moved: [number, P3][] = [];
    for (const i of around) {
      const k = knots[i];
      let m: P3 = [0, 0, 0];
      for (const b of beside[i]) m = add(m, knots[b].p, 1 / beside[i].length);
      let p = lerp3(k.p, m, 0.55);
      if (i < jacketEnd) p = ontoSurface(jacket, p);
      else if (Math.abs(k.p[0]) < 1e-6) p = [0, p[1], p[2]];
      else p = ontoSurface(legSide(k), p);
      moved.push([i, p]);
    }
    for (const [i, p] of moved) knots[i].p = p;
  }

  // The bones' shares, evened out between neighbours so nothing tears.
  let weights = new Float32Array(count * BONES);
  knots.forEach((k, i) => carry(k, weights.subarray(i * BONES, (i + 1) * BONES)));
  for (let pass = 0; pass < 4; pass++) {
    const next = new Float32Array(weights.length);
    for (let i = 0; i < count; i++)
      for (let b = 0; b < BONES; b++) {
        let sum = 0;
        for (const n of beside[i]) sum += weights[n * BONES + b];
        next[i * BONES + b] = 0.5 * weights[i * BONES + b] + (0.5 * sum) / beside[i].length;
      }
    weights = next;
  }

  const positions: number[] = [];
  const shades = new Float32Array(count);
  const crease = new Uint8Array(count);
  const creaseM = new Float32Array(count);
  const bones = new Uint8Array(count * 4);
  const shares = new Float32Array(count * 4);
  knots.forEach((k, i) => {
    const field = i < jacketEnd ? jacket : legSide(k);
    const inward = k.shade < 1;
    const n: P3 = k.part === 'neck' ? unit([k.p[0], 0, k.p[2]]) : slope(field, k.p);
    const fold = inward ? { crease: 0, metres: 0, still: 0 } : creaseOf(k);
    const edge = k.part === 'trunk' && (k.p[1] < 0.9 || k.p[1] > 1.5) ? 0.3 : 1;
    positions.push(...add(k.p, n, fold.still * edge + k.lift));
    crease[i] = fold.crease;
    creaseM[i] = fold.metres;
    // How open a place is: dark under the hem, between the legs, under the arms and in the creases.
    const open = (d: number) => clamp(whole(k.p[0] + n[0] * d, k.p[1] + n[1] * d, k.p[2] + n[2] * d) / d, 0, 1);
    const sky = k.part === 'neck' ? 0.75 : 0.32 + 0.68 * (0.55 * open(0.04) + 0.45 * open(0.12));
    const valley = clamp(-(fold.metres + fold.still * 1.5) / 0.006, -0.4, 1);
    shades[i] = k.shade * sky * (1 - 0.3 * valley);
    const w = weights.subarray(i * BONES, (i + 1) * BONES);
    const most = Array.from(w.keys()).sort((a, b) => w[b] - w[a]).slice(0, 4);
    const total = most.reduce((sum, b) => sum + w[b], 0);
    most.forEach((b, q) => {
      bones[i * 4 + q] = b;
      shares[i * 4 + q] = w[b] / total;
    });
  });

  // A knot where two colours meet is repeated, one for each.
  const colors: number[] = [];
  const cloths: (Cloth | null)[] = knots.map(() => null);
  const repeats: number[] = [];
  const twins = new Map<string, number>();
  const wear = (k: number, cloth: Cloth): number => {
    if (cloths[k] === null) cloths[k] = cloth;
    if (cloths[k] === cloth) return k;
    const key = `${k} ${cloth}`;
    let twin = twins.get(key);
    if (twin === undefined) {
      twin = count + repeats.length;
      twins.set(key, twin);
      repeats.push(k);
      cloths.push(cloth);
    }
    return twin;
  };
  const indices: number[] = [];
  for (const { corners, cloth } of quads) {
    const [a, b, c, d] = corners.map((k) => wear(k, cloth));
    indices.push(a, b, c, a, c, d);
  }
  cloths.forEach((cloth, i) => colors.push(...rgb(cloth ?? 'jacket', shades[i < count ? i : repeats[i - count]])));
  for (const k of repeats) positions.push(positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]);

  const result: Clothes = {
    own: count,
    count: cloths.length,
    positions: Float32Array.from(positions),
    normals: new Float32Array(positions.length),
    colors: Float32Array.from(colors),
    indices: Uint32Array.from(indices),
    bones, shares, crease, creaseM,
    repeats: Uint32Array.from(repeats),
  };
  faceOut(result, knots);
  normalsOf(result, result.positions, result.normals);
  return result;
}

/** Turns round any triangle that faces into the body. */
function faceOut(c: Clothes, knots: Knot[]): void {
  const { positions: p, indices } = c;
  const at = (i: number): P3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  // Each part's quads were laid one way round: one look at the part settles all of them.
  const votes = new Map<string, number>();
  const partOf = (i: number) => {
    const k = knots[i < c.own ? i : c.repeats[i - c.own]];
    return `${k.part}${k.part === 'sleeve' || k.part === 'leg' ? k.side : ''}`;
  };
  const owner = (t: number) => {
    const names = [partOf(indices[t]), partOf(indices[t + 1]), partOf(indices[t + 2])];
    return names.find((name) => name.startsWith('sleeve') || name.startsWith('leg')) ?? names[0];
  };
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, d] = [at(indices[t]), at(indices[t + 1]), at(indices[t + 2])];
    const k = knots[indices[t] < c.own ? indices[t] : c.repeats[indices[t] - c.own]];
    if (k.shade < 1) continue;
    const n = cross(sub(b, a), sub(d, a));
    const out = k.part === 'neck' ? ([a[0], 0, a[2]] as P3) : slope(k.part === 'leg' || k.part === 'seat' ? legs[a[0] >= 0 ? 0 : 1] : jacket, a);
    votes.set(owner(t), (votes.get(owner(t)) ?? 0) + dot(n, out));
  }
  for (let t = 0; t < indices.length; t += 3) {
    if ((votes.get(owner(t)) ?? 0) >= 0) continue;
    const b = indices[t + 1];
    indices[t + 1] = indices[t + 2];
    indices[t + 2] = b;
  }
}

/** Normals from the triangles round each vertex, the same on both sides of a change of colour. */
export function normalsOf(c: Clothes, p: Float32Array, out: Float32Array): void {
  const { indices, repeats, own } = c;
  out.fill(0);
  for (let t = 0; t < indices.length; t += 3) {
    let a = indices[t];
    let b = indices[t + 1];
    let d = indices[t + 2];
    if (a >= own) a = repeats[a - own];
    if (b >= own) b = repeats[b - own];
    if (d >= own) d = repeats[d - own];
    a *= 3;
    b *= 3;
    d *= 3;
    const ux = p[b] - p[a];
    const uy = p[b + 1] - p[a + 1];
    const uz = p[b + 2] - p[a + 2];
    const vx = p[d] - p[a];
    const vy = p[d + 1] - p[a + 1];
    const vz = p[d + 2] - p[a + 2];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    out[a] += x;
    out[a + 1] += y;
    out[a + 2] += z;
    out[b] += x;
    out[b + 1] += y;
    out[b + 2] += z;
    out[d] += x;
    out[d + 1] += y;
    out[d + 2] += z;
  }
  for (let i = 0; i < own * 3; i += 3) {
    const l = Math.sqrt(out[i] * out[i] + out[i + 1] * out[i + 1] + out[i + 2] * out[i + 2]);
    if (l > 1e-12) {
      out[i] /= l;
      out[i + 1] /= l;
      out[i + 2] /= l;
    } else out[i + 1] = 1;
  }
  for (let r = 0; r < repeats.length; r++) {
    const from = repeats[r] * 3;
    const to = (own + r) * 3;
    out[to] = out[from];
    out[to + 1] = out[from + 1];
    out[to + 2] = out[from + 2];
  }
}

/** Bends the clothes: each bone's movement (`movesOf`) and how far each crease's joint is bent, 0 to 1. */
export function bendClothes(c: Clothes, moves: Float64Array, bent: Float32Array, positions: Float32Array, normals: Float32Array): void {
  const { own, positions: p, normals: n, bones, shares, crease, creaseM, repeats } = c;
  for (let i = 0; i < own; i++) {
    const o = i * 3;
    const out = creaseM[i] * bent[crease[i]];
    const x = p[o] + n[o] * out;
    const y = p[o + 1] + n[o + 1] * out;
    const z = p[o + 2] + n[o + 2] * out;
    let px = 0;
    let py = 0;
    let pz = 0;
    for (let q = i * 4; q < i * 4 + 4; q++) {
      const w = shares[q];
      if (w === 0) continue;
      const m = bones[q] * 12;
      px += w * (moves[m] * x + moves[m + 1] * y + moves[m + 2] * z + moves[m + 3]);
      py += w * (moves[m + 4] * x + moves[m + 5] * y + moves[m + 6] * z + moves[m + 7]);
      pz += w * (moves[m + 8] * x + moves[m + 9] * y + moves[m + 10] * z + moves[m + 11]);
    }
    positions[o] = px;
    positions[o + 1] = py;
    positions[o + 2] = pz;
  }
  for (let r = 0; r < repeats.length; r++) {
    const from = repeats[r] * 3;
    const to = (own + r) * 3;
    positions[to] = positions[from];
    positions[to + 1] = positions[from + 1];
    positions[to + 2] = positions[from + 2];
  }
  normalsOf(c, positions, normals);
}

/** The clothes cut up by bone, for an engine that cannot bend a mesh. */
export interface Piece {
  bone: number;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

/** How much of a vertex a bone must carry for the piece it carries to reach that far. */
const OVERLAP = 0.3;

/**
 * One stiff piece for each bone that carries cloth, in the stance the clothes are cut in: the pieces
 * overlap round the joints, so that no gap opens when they turn.
 */
export function piecesOf(c: Clothes): Piece[] {
  const pieces: Piece[] = [];
  const share = (i: number, bone: number) => {
    const o = (i < c.own ? i : c.repeats[i - c.own]) * 4;
    let sum = 0;
    for (let q = o; q < o + 4; q++) if (c.bones[q] === bone) sum += c.shares[q];
    return sum;
  };
  for (let bone = 0; bone < BONES; bone++) {
    const place = new Map<number, number>();
    const indices: number[] = [];
    for (let t = 0; t < c.indices.length; t += 3) {
      const corners = [c.indices[t], c.indices[t + 1], c.indices[t + 2]];
      if (Math.max(...corners.map((i) => share(i, bone))) < OVERLAP) continue;
      for (const i of corners) {
        if (!place.has(i)) place.set(i, place.size);
        indices.push(place.get(i)!);
      }
    }
    if (!indices.length) continue;
    const from = [...place.keys()];
    const pick = (a: Float32Array) => Float32Array.from(from.flatMap((i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]));
    pieces.push({ bone, positions: pick(c.positions), normals: pick(c.normals), colors: pick(c.colors), indices: Uint32Array.from(indices) });
  }
  return pieces;
}
