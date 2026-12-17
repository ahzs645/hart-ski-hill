/**
 * Where the groomer has been: for each half metre of the hill, how far the snow is
 * from the nearest run's centre line and which way is across it. The snow shader
 * draws its grooves from this, so they follow every bend of a run, and the riding
 * reads its grip from it, so what looks groomed rides groomed.
 *
 * A hill that fits one `FIELD_WINDOW_M` square has one field of all of it. A larger one has a field
 * of the square round the rider (`RunFields`), and the next one is built a little each frame before
 * the rider reaches the edge of the last, then swapped in whole: the same grip and grooves, never the
 * whole hill at once.
 */

import { DataUtils } from 'three';
import type { RunInfo, Vec2 } from '../../hill/types';
import { groomingOf } from '../../hill/grooming';

const MARGIN_M = 2;
/** The side of the square a field covers on a hill too large for one. */
export const FIELD_WINDOW_M = 640;
/** How far the rider may go from a field's centre before the next is built round them. */
export const FIELD_RECENTRE_M = 150;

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
  /** Local metres of the first cell; 0 when absent, for a field of the whole hill. */
  x?: number;
  z?: number;
  /** The same as half floats, for a texture, made with the field when it was built a frame at a time. */
  half?: Uint16Array;
}

/** The groomed lines of a hill's runs: a glade is skied among its trees, and nobody grooms it. */
export function groomedLines(runs: readonly RunInfo[]): GroomedLine[] {
  return runs.filter((run) => !run.gladed).map((run) => ({ line: run.local, ...groomingOf(run) }));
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

export function buildRunField(runs: GroomedLine[], widthM: number, heightM: number, cellM = 0.5, x = 0, z = 0): RunField {
  const steps = fieldSteps(
    runs.map(({ line, halfWidthM, firm }) => ({ line: roundCorners(line), halfWidthM, firm })),
    widthM,
    heightM,
    cellM,
    x,
    z,
  );
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** A field built a segment at a time: it yields after each, and returns the field. */
function* fieldSteps(
  runs: GroomedLine[],
  widthM: number,
  heightM: number,
  cellM: number,
  x0: number,
  z0: number,
): Generator<void, RunField> {
  const width = Math.ceil(widthM / cellM) + 1;
  const height = Math.ceil(heightM / cellM) + 1;
  const data = new Float32Array(width * height * 4);
  const best = new Float32Array(width * height).fill(MARGIN_M);
  for (const { line, halfWidthM, firm } of runs) {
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
      const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - x0) / cellM));
      const c1 = Math.min(width - 1, Math.ceil((Math.max(a.x, b.x) + reach - x0) / cellM));
      const r0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach - z0) / cellM));
      const r1 = Math.min(height - 1, Math.ceil((Math.max(a.z, b.z) + reach - z0) / cellM));
      if (c0 > c1 || r0 > r1) continue;
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const px = x0 + c * cellM - a.x;
          const pz = z0 + r * cellM - a.z;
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
      yield;
    }
  }
  return x0 === 0 && z0 === 0 ? { width, height, cellM, data } : { width, height, cellM, data, x: x0, z: z0 };
}

/** How the snow is at a point: groomed 0-1, and how firm. */
export function surfaceIn(field: RunField, x: number, z: number): { groomed: number; firm: number } {
  const c = Math.round((x - (field.x ?? 0)) / field.cellM);
  const r = Math.round((z - (field.z ?? 0)) / field.cellM);
  if (c < 0 || r < 0 || c >= field.width || r >= field.height) return { groomed: 0, firm: 0 };
  const k = (r * field.width + c) * 4;
  const groomed = field.data[k + 1];
  return { groomed, firm: groomed > 0 ? Math.hypot(field.data[k + 2], field.data[k + 3]) - 1 : 0 };
}

/** Converts a field to half floats for a texture, a slice at a time. */
function* halfSteps(field: RunField): Generator<void, RunField> {
  const half = new Uint16Array(field.data.length);
  const SLICE = 65536;
  for (let i = 0; i < half.length; i += SLICE) {
    const end = Math.min(half.length, i + SLICE);
    for (let k = i; k < end; k++) half[k] = DataUtils.toHalfFloat(field.data[k]);
    yield;
  }
  return { ...field, half };
}

/**
 * The run field of a hill as the rider needs it: all of it for a hill that fits one window, else the
 * window round the rider, the next one prepared as they go (`follow`), and one made at once wherever
 * the snow is asked for outside the window (`surfaceAt`), so nothing is ever read as ungroomed by mistake.
 */
export class RunFields {
  /** True when one field is the whole hill and never moves. */
  readonly whole: boolean;
  field: RunField;
  private readonly lines: GroomedLine[];
  private readonly cellM: number;
  private readonly windowM: number;
  private next: { x: number; z: number; steps: Generator<void, RunField> } | null = null;

  constructor(runs: GroomedLine[], widthM: number, heightM: number, { cellM = 0.5, windowM = FIELD_WINDOW_M, x = widthM / 2, z = heightM / 2 } = {}) {
    this.cellM = cellM;
    this.windowM = windowM;
    this.whole = Math.max(widthM, heightM) <= windowM;
    this.lines = runs.map(({ line, halfWidthM, firm }) => ({ line: roundCorners(line), halfWidthM, firm }));
    this.field = this.whole ? buildRunField(runs, widthM, heightM, cellM) : this.finish(this.around(x, z));
  }

  /** The centre of the field in use. */
  get centre(): Vec2 {
    const f = this.field;
    return { x: (f.x ?? 0) + ((f.width - 1) * f.cellM) / 2, z: (f.z ?? 0) + ((f.height - 1) * f.cellM) / 2 };
  }

  /** The steps of a field of the window centred near (x, z), its corner on a whole cell. */
  private around(x: number, z: number): Generator<void, RunField> {
    const half = this.windowM / 2;
    const x0 = Math.round((x - half) / this.cellM) * this.cellM;
    const z0 = Math.round((z - half) / this.cellM) * this.cellM;
    const near = this.linesOver(x0, z0, this.windowM);
    return (function* (cellM: number, windowM: number) {
      const field = yield* fieldSteps(near, windowM, windowM, cellM, x0, z0);
      return yield* halfSteps(field);
    })(this.cellM, this.windowM);
  }

  private finish(steps: Generator<void, RunField>): RunField {
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
    }
  }

  /** Whether (x, z) is far enough inside the field in use. */
  private inside(x: number, z: number, margin: number): boolean {
    const f = this.field;
    const x0 = f.x ?? 0;
    const z0 = f.z ?? 0;
    return x > x0 + margin && z > z0 + margin && x < x0 + (f.width - 1) * f.cellM - margin && z < z0 + (f.height - 1) * f.cellM - margin;
  }

  /**
   * Called each frame with the rider's place: prepares the next window a little at a time, for at
   * most `budgetMs`, and returns true on the frame the new one takes over.
   */
  follow(x: number, z: number, budgetMs = 2): boolean {
    if (this.whole) return false;
    const { centre } = this;
    if (!this.next && Math.hypot(x - centre.x, z - centre.z) > FIELD_RECENTRE_M) this.next = { x, z, steps: this.around(x, z) };
    if (!this.next) return false;
    const until = performance.now() + budgetMs;
    do {
      const step = this.next.steps.next();
      if (step.done) {
        this.field = step.value;
        this.next = null;
        return true;
      }
    } while (performance.now() < until);
    return false;
  }

  /** The snow at (x, z), from the field in use; outside it, from a window made round (x, z) at once. */
  surfaceAt(x: number, z: number): { groomed: number; firm: number } {
    if (!this.whole && !this.inside(x, z, MARGIN_M)) {
      this.field = this.finish(this.around(x, z));
      this.next = null;
    }
    return surfaceIn(this.field, x, z);
  }

  /** A field of any square of the hill, made at once (for a picture drawn a window at a time). */
  fieldOver(x0: number, z0: number, sideM: number, cellM = this.cellM): RunField {
    return this.finish(this.stepsOver(x0, z0, sideM, cellM));
  }

  /** The same, a segment at a time: step it a little each frame, and it returns the field. */
  stepsOver(x0: number, z0: number, sideM: number, cellM = this.cellM): Generator<void, RunField> {
    return fieldSteps(this.linesOver(x0, z0, sideM), sideM, sideM, cellM, x0, z0);
  }

  /** The runs with a stretch that comes within reach of a square: the others cannot touch its field. */
  private linesOver(x0: number, z0: number, sideM: number): GroomedLine[] {
    return this.lines.filter(({ line, halfWidthM }) => {
      const reach = halfWidthM + MARGIN_M;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        if (Math.max(a.x, b.x) + reach < x0 || Math.min(a.x, b.x) - reach > x0 + sideM) continue;
        if (Math.max(a.z, b.z) + reach < z0 || Math.min(a.z, b.z) - reach > z0 + sideM) continue;
        return true;
      }
      return false;
    });
  }
}
