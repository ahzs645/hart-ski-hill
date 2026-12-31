/**
 * The trees whose snow has come off, which stay bare for the rest of the ride: the lower branches of one the rider
 * brushed, the whole of one they ran into, most of one a gust shook. By the hill's clock, so a replay shows each tree
 * as it was then. Numbers only.
 */

import type { BareCrown } from './rideRenderer';

/** Most trees kept in mind; past it the first to be shaken has its snow again. */
const KEPT = 600;
/** How many a picture is given: the nearest. */
export const SHOWN = 32;
/** Only those this near are worth a place among them, metres. */
const NEAR_M = 220;

export interface Shaken {
  x: number;
  z: number;
  /** How far its branches reach from the middle, metres. */
  crownM: number;
  topY: number;
  share: number;
}

export class BareCrowns {
  private readonly list: (BareCrown & { clock: number })[] = [];
  private shown: BareCrown[] = [];
  private told = '';

  get count(): number {
    return this.list.length;
  }

  /** Takes the snow off a tree. What is bare already stays so. */
  shake({ x, z, crownM, topY, share }: Shaken, clock: number): void {
    const last = this.list.filter((c) => c.x === x && c.z === z).at(-1);
    if (last && last.topY >= topY - 0.05 && last.share >= share - 0.02) return;
    this.list.push({
      x, z, clock,
      reachM: crownM + 0.4,
      topY: Math.max(topY, last?.topY ?? -Infinity),
      share: Math.max(share, last?.share ?? 0),
    });
    if (this.list.length > KEPT) this.list.shift();
  }

  clear(): void {
    this.list.length = 0;
  }

  /** Those bare at `clock` nearest to a place, or null while they are the ones last given. */
  changed(x: number, z: number, clock: number): readonly BareCrown[] | null {
    const latest = new Map<string, BareCrown>();
    for (const { clock: when, ...crown } of this.list) if (when <= clock) latest.set(`${crown.x},${crown.z}`, crown);
    const away = (c: BareCrown) => Math.hypot(c.x - x, c.z - z);
    const near = [...latest.values()].filter((c) => away(c) < NEAR_M).sort((a, b) => away(a) - away(b)).slice(0, SHOWN);
    const told = near.map((c) => `${c.x},${c.z},${c.topY.toFixed(1)},${c.share.toFixed(2)}`).sort().join(';');
    if (told === this.told) return null;
    this.told = told;
    this.shown = near;
    return near;
  }

  /** What a picture was last given, for one that starts afresh. */
  get current(): readonly BareCrown[] {
    return this.shown;
  }
}
