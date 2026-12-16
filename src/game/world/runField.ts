/**
 * Where the groomer has been: for each half metre of the hill, how far the snow is
 * from the nearest run's centre line and which way is across it. The snow shader
 * draws its grooves from this, so they follow every bend of a run, and the riding
 * reads its grip from it, so what looks groomed rides groomed.
 */

import type { Vec2 } from '../../hill/types';

const MARGIN_M = 2;

export interface GroomedLine {
  line: Vec2[];
  halfWidthM: number;
  firm: number;
}

export interface RunField {
  width: number;
  height: number;
  cellM: number;
  /**
   * Four values a cell: signed metres from the centre line, groomed 0-1, then the
   * direction across the run, whose length is 1 plus how firm the snow is.
   */
  data: Float32Array;
}

/** Rounds a surveyed line's corners (Chaikin), so grooves bend instead of folding. */
export function roundCorners(line: Vec2[], passes = 3): Vec2[] {
  let pts = line;
  for (let k = 0; k < passes && pts.length > 2; k++) {
    const next: Vec2[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      next.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

export function buildRunField(runs: GroomedLine[], widthM: number, heightM: number, cellM = 0.5): RunField {
  const width = Math.ceil(widthM / cellM) + 1;
  const height = Math.ceil(heightM / cellM) + 1;
  const data = new Float32Array(width * height * 4);
  const best = new Float32Array(width * height).fill(MARGIN_M);
  for (const { line: raw, halfWidthM, firm } of runs) {
    const line = roundCorners(raw);
    const reach = halfWidthM + MARGIN_M;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const ax = -dz / len;
      const az = dx / len;
      const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach) / cellM));
      const c1 = Math.min(width - 1, Math.ceil((Math.max(a.x, b.x) + reach) / cellM));
      const r0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach) / cellM));
      const r1 = Math.min(height - 1, Math.ceil((Math.max(a.z, b.z) + reach) / cellM));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const px = c * cellM - a.x;
          const pz = r * cellM - a.z;
          const t = Math.min(1, Math.max(0, (px * dx + pz * dz) / (len * len)));
          const d = Math.hypot(px - dx * t, pz - dz * t);
          const k = r * width + c;
          // Where runs meet, the one whose edge is further away wins.
          const past = d - halfWidthM;
          if (past >= best[k]) continue;
          best[k] = past;
          const groomed = Math.min(1, Math.max(0, (0.6 - past) / 1.2));
          data.set([px * ax + pz * az, groomed, ax * (1 + firm), az * (1 + firm)], k * 4);
        }
      }
    }
  }
  return { width, height, cellM, data };
}

/** How the snow is at a point: groomed 0-1, and how firm. */
export function surfaceIn(field: RunField, x: number, z: number): { groomed: number; firm: number } {
  const c = Math.round(x / field.cellM);
  const r = Math.round(z / field.cellM);
  if (c < 0 || r < 0 || c >= field.width || r >= field.height) return { groomed: 0, firm: 0 };
  const k = (r * field.width + c) * 4;
  const groomed = field.data[k + 1];
  return { groomed, firm: groomed > 0 ? Math.hypot(field.data[k + 2], field.data[k + 3]) - 1 : 0 };
}
