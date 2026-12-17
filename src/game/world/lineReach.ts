import type { Vec2 } from '../../hill/types';

export const cellKey = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);

export function distanceToPath(x: number, z: number, line: Vec2[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const dx = line[i].x - a.x;
    const dz = line[i].z - a.z;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / len2));
    best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
  }
  return best;
}

/**
 * Whether a point lies within `reachM` of any of some lines, asking only the stretches near it: the
 * same answer as measuring to every line (`distanceToPath`), in time that does not grow with the hill.
 */
export class LineReach {
  private readonly cellM: number;
  private readonly cells = new Map<number, [Vec2, Vec2][]>();

  constructor(lines: readonly Vec2[][], private readonly reachM: number) {
    this.cellM = Math.max(16, reachM * 2);
    for (const line of lines) this.add(line);
  }

  add(line: readonly Vec2[]): void {
    const reachM = this.reachM;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const c0 = Math.floor((Math.min(a.x, b.x) - reachM) / this.cellM);
      const c1 = Math.floor((Math.max(a.x, b.x) + reachM) / this.cellM);
      const r0 = Math.floor((Math.min(a.z, b.z) - reachM) / this.cellM);
      const r1 = Math.floor((Math.max(a.z, b.z) + reachM) / this.cellM);
      for (let c = c0; c <= c1; c++) {
        for (let r = r0; r <= r1; r++) {
          const key = cellKey(c, r);
          const list = this.cells.get(key);
          if (list) list.push([a, b]);
          else this.cells.set(key, [[a, b]]);
        }
      }
    }
  }

  /** A marker already placed along a run. */
  addPoint(point: Vec2): void {
    this.add([point, point]);
  }

  /** Run markers require strict distance. Tree clearances include the boundary. */
  near(x: number, z: number, inclusive = true): boolean {
    for (const [a, b] of this.cells.get(cellKey(Math.floor(x / this.cellM), Math.floor(z / this.cellM))) ?? []) {
      const distance = distanceToPath(x, z, [a, b]);
      if (distance < this.reachM || (inclusive && distance === this.reachM)) return true;
    }
    return false;
  }
}
