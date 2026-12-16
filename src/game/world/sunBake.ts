/**
 * Long shadows for the whole view. Sweeping the grid from the sun's side, each
 * cell's shadow is the taller of its neighbour's top and that neighbour's own
 * shadow, less the drop over one step: one pass, however long the shadows are.
 */

export interface SunBakeInput {
  size: number;
  cellM: number;
  /** Ground height, and the top of anything standing on it. */
  ground: Float32Array;
  tops: Float32Array;
  /** Unit vector towards the sun: x east, y up, z south. */
  sun: { x: number; y: number; z: number };
}

/** Returns 255 where the sun reaches the ground and 0 in full shadow. */
export function bakeSun({ size, cellM, ground, tops, sun }: SunBakeInput): Uint8Array {
  const flat = Math.hypot(sun.x, sun.z) || 1;
  const major = Math.max(Math.abs(sun.x), Math.abs(sun.z));
  const alongX = Math.abs(sun.x) >= Math.abs(sun.z);
  const slide = (alongX ? sun.z : sun.x) / major;
  const towards = Math.sign(alongX ? sun.x : sun.z) || 1;
  const drop = (cellM * (flat / major) * sun.y) / flat;
  const shadow = new Float32Array(size * size).fill(-Infinity);
  const out = new Uint8Array(size * size).fill(255);
  const at = (main: number, cross: number) => (alongX ? cross * size + main : main * size + cross);
  const first = towards > 0 ? size - 2 : 1;
  for (let step = 0; step < size - 1; step++) {
    const main = first - step * towards;
    const from = main + towards;
    for (let cross = 0; cross < size; cross++) {
      const pos = Math.min(size - 1, Math.max(0, cross + slide));
      const lo = Math.min(size - 2, Math.floor(pos));
      const t = pos - lo;
      const a = at(from, lo);
      const b = at(from, lo + 1);
      const height = Math.max(tops[a], shadow[a]) * (1 - t) + Math.max(tops[b], shadow[b]) * t - drop;
      const i = at(main, cross);
      shadow[i] = height;
      out[i] = Math.round(255 * Math.min(1, Math.max(0, 0.5 - (height - ground[i]) / 1.6)));
    }
  }
  return out;
}
