/**
 * Shaped snow on top of the ground: moguls on runs known to have them, and the
 * terrain park's two jumps. The same heights are ridden and drawn.
 */

import type { RunInfo, Vec2 } from '../../hill/types';
import { groomingOf } from '../../hill/grooming';

const MOGUL_M = 4.2;
const MOGUL_HEIGHT_M = 0.55;

const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

export interface SnowShape {
  /** Local box the shape stays inside. */
  box: { x0: number; z0: number; x1: number; z1: number };
  heightAt(x: number, z: number): number;
}

interface Along {
  /** Metres from the top of the line, and signed metres across it. */
  s: number;
  side: number;
}

function along(line: Vec2[], x: number, z: number): Along {
  let best = Infinity;
  let out: Along = { s: 0, side: Infinity };
  let s = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const dx = line[i].x - a.x;
    const dz = line[i].z - a.z;
    const len = Math.hypot(dx, dz) || 1e-6;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (len * len)));
    const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
    if (d < best) {
      best = d;
      out = { s: s + t * len, side: ((x - a.x) * -dz + (z - a.z) * dx) / len };
    }
    s += len;
  }
  return out;
}

function boxOf(points: Vec2[], margin: number): SnowShape['box'] {
  const xs = points.map((p) => p.x);
  const zs = points.map((p) => p.z);
  return {
    x0: Math.min(...xs) - margin,
    z0: Math.min(...zs) - margin,
    x1: Math.max(...xs) + margin,
    z1: Math.max(...zs) + margin,
  };
}

/** Staggered bumps down the run, fading out at its edges and ends. */
export function mogulField(run: Pick<RunInfo, 'local' | 'lengthM'>, halfWidthM: number): SnowShape {
  return {
    box: boxOf(run.local, halfWidthM),
    heightAt(x, z) {
      const { s, side } = along(run.local, x, z);
      const fade = smooth((halfWidthM - Math.abs(side)) / 1.5) * smooth(s / 8) * smooth((run.lengthM - s) / 8);
      if (fade <= 0) return 0;
      const a = Math.sin(((s + side) * Math.PI) / MOGUL_M);
      const b = Math.sin(((s - side) * Math.PI) / MOGUL_M);
      return MOGUL_HEIGHT_M * (a * b * 0.5 + 0.5) * fade;
    },
  };
}

/** A jump across the line of travel: a rising curve, a short deck and a landing. */
export function kicker(at: Vec2, tx: number, tz: number, heightM = 1, halfWidthM = 1.9): SnowShape {
  const up = 5.5;
  const deck = 0.8;
  const down = 5;
  return {
    box: boxOf([at, { x: at.x + tx * (up + deck + down), z: at.z + tz * (up + deck + down) }], halfWidthM + 1),
    heightAt(x, z) {
      const s = (x - at.x) * tx + (z - at.z) * tz;
      const side = Math.abs((z - at.z) * tx - (x - at.x) * tz);
      const across = smooth((halfWidthM + 0.7 - side) / 0.7);
      if (across === 0 || s <= 0 || s >= up + deck + down) return 0;
      // The lip is the steepest part, so it throws the rider up as well as along.
      const profile = s < up ? (s / up) ** 1.9 : s < up + deck ? 1 : 1 - smooth((s - up - deck) / down);
      return heightM * profile * across;
    },
  };
}

export function isPark(run: Pick<RunInfo, 'name'>): boolean {
  return /terrain park/i.test(run.name ?? '');
}

/** Where things stand along a run: a share of its length, and metres to its right. */
export function besideRun(line: Vec2[], share: number, right: number): { x: number; z: number; tx: number; tz: number } {
  const lengths = line.slice(1).map((p, i) => Math.hypot(p.x - line[i].x, p.z - line[i].z));
  let left = lengths.reduce((a, b) => a + b, 0) * share;
  let i = 0;
  while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
  const tx = (line[i + 1].x - line[i].x) / lengths[i];
  const tz = (line[i + 1].z - line[i].z) / lengths[i];
  return { x: line[i].x + tx * left - tz * right, z: line[i].z + tz * left + tx * right, tx, tz };
}

export function snowShapes(runs: RunInfo[]): SnowShape[] {
  const shapes: SnowShape[] = [];
  for (const run of runs) {
    const { moguls, halfWidthM } = groomingOf(run);
    if (moguls) shapes.push(mogulField(run, halfWidthM));
    if (isPark(run)) {
      for (const [share, right] of [[0.44, -2.6], [0.66, -2.2]]) {
        const at = besideRun(run.local, share, right);
        shapes.push(kicker(at, at.tx, at.tz));
      }
    }
  }
  return shapes;
}

export function shapedHeight(shapes: SnowShape[], x: number, z: number): number {
  let h = 0;
  for (const shape of shapes) {
    const { box } = shape;
    if (x < box.x0 || x > box.x1 || z < box.z0 || z > box.z1) continue;
    h = Math.max(h, shape.heightAt(x, z));
  }
  return h;
}
