/**
 * What the rider throws into the air, and when: the sheet off an edge, the wall in front of a slide, the plume behind in
 * powder, the ring of a landing, a pole's flick, the snow of a brushed branch, a breath, and the glitter of cold air.
 * Only numbers: `throwSnow` of whatever draws the ride takes them (`rideRenderer.ts`), and `sprayPuffs.ts` moves them.
 *
 * Written after Cold Smoke's `10_spray.js` and `10b_grains.js` (MIT, NOTICE.md): the fine part and the grains thrown
 * together, the harder the turn the taller the sheet, a low fan off firm snow and a wall off powder.
 */

import type { SnowKind } from './world/sprayPuffs';

export type Throw = (
  x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number, kind?: SnowKind,
) => void;

/** The rider as the snow under them knows it. */
export interface Throwing {
  x: number;
  y: number;
  z: number;
  /** The way the gear points, radians: 0 along +z. */
  heading: number;
  vx: number;
  vz: number;
  speed: number;
  /** The edge in the snow, -1 to 1: right positive. */
  bite: number;
  /** How far the edges are driven over, 0 to 1. */
  deep: number;
  /** The gear across the travel, 0 to 1. */
  across: number;
  plough: number;
  /** 0 on a groomed run, 1 in powder. */
  powder: number;
  /** Half the length of the gear, metres. */
  halfM: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const some = (from: number, to: number) => from + Math.random() * (to - from);
/** Bits a second at full effort: the cloud, and the grains and crystals in it. */
const MIST_RATE = 250;
const GRIT_RATE = 620;
const LUMP_RATE = 46;
/** How large a broken piece is, metres: most are small. */
const lump = () => 0.028 + 0.028 * Math.random() ** 2;

export class SnowThrown {
  private mistDue = 0;
  private gritDue = 0;
  private lumpsDue = 0;
  private glitterDue = 0;

  constructor(private readonly toss: Throw) {}

  /** Riding on the snow for `dt` seconds. */
  ride(dt: number, r: Throwing): void {
    if (r.speed < 2) return;
    const pace = clamp((r.speed - 2) / 13, 0, 1.25);
    const cut = Math.abs(r.bite) * (0.5 + 0.5 * r.deep) * (1 - r.across);
    const effort = pace * (cut + r.across * 1.5 + r.plough * 0.5 + r.powder * 0.55 + 0.04);
    this.mistDue += effort * MIST_RATE * (0.8 + 0.2 * r.powder) * dt;
    this.gritDue += effort * GRIT_RATE * dt;
    const fx = Math.sin(r.heading);
    const fz = Math.cos(r.heading);
    // A sheet leaves the outside of the turn; a straight plume, a plough and a slide throw to both sides.
    const turning = cut > 0.12 ? -Math.sign(r.bite) : 0;
    const bit = (kind: SnowKind) => {
      const side = turning && Math.random() < 0.9 ? turning : Math.random() < 0.5 ? -1 : 1;
      // Anywhere along the way covered since the last frame, so the sheet has no gaps at speed.
      const since = Math.random() * dt;
      const along = some(-1, 0.25) * r.halfM;
      const out = (0.7 + r.speed * 0.2 * (0.35 + cut + 0.5 * r.plough)) * some(0.45, 1.15) * (1 - 0.7 * r.across);
      const tall = 0.5 + 0.35 * r.deep + 0.45 * r.powder + 0.5 * r.across;
      const up = (0.4 + r.speed * 0.17 * (0.3 + cut + r.across + 0.5 * r.powder)) * tall * some(0.35, 1.2);
      // A slide pushes the snow ahead of it; an edge lets it go as it passes.
      const fine = kind === 'mist';
      const carried = r.across > 0.4 ? some(0.6, 1) : fine ? some(0.3, 0.75) : some(0.15, 0.5);
      this.toss(
        r.x - r.vx * since + fx * along - fz * side * 0.12,
        r.y + 0.04,
        r.z - r.vz * since + fz * along + fx * side * 0.12,
        r.vx * carried - fz * side * out * (fine ? 1.25 : 1),
        up * (fine ? 1.3 : 1),
        r.vz * carried + fx * side * out * (fine ? 1.25 : 1),
        fine ? 0.26 + 0.16 * r.powder + 0.1 * effort : kind === 'grain' ? some(0.016, 0.04) : kind === 'lump' ? lump() : some(0.01, 0.018),
        kind,
      );
    };
    for (; this.mistDue >= 1; this.mistDue -= 1) bit('mist');
    for (; this.gritDue >= 1; this.gritDue -= 1) bit(Math.random() < 0.55 ? 'grain' : 'glint');
    // Soft snow breaks as well as it blows: pieces of it, off the edges and out of the trench.
    this.lumpsDue += effort * LUMP_RATE * r.powder * dt;
    for (; this.lumpsDue >= 1; this.lumpsDue -= 1) bit('lump');
  }

  /** The gear, or the rider, driven into the snow at `impact` m/s: it goes out sideways from under them. */
  land(impact: number, r: Throwing): void {
    const hard = clamp((impact - 1.5) / 6, 0, 1);
    const fx = Math.sin(r.heading);
    const fz = Math.cos(r.heading);
    const bits = (count: number, kind: SnowKind) => {
      for (let i = 0; i < count; i++) {
        const side = Math.random() < 0.5 ? -1 : 1;
        const along = some(-1, 1);
        const out = some(0.8, 3.4) * (0.45 + hard);
        this.toss(
          r.x + fx * along * r.halfM - fz * side * 0.15,
          r.y + 0.04,
          r.z + fz * along * r.halfM + fx * side * 0.15,
          r.vx * some(0.2, 0.6) - fz * side * out + fx * along * 0.8,
          some(0.5, 3.4) * (0.35 + hard),
          r.vz * some(0.2, 0.6) + fx * side * out + fz * along * 0.8,
          kind === 'mist' ? 0.22 + 0.26 * hard : kind === 'grain' ? some(0.016, 0.05) : kind === 'lump' ? lump() : some(0.01, 0.018),
          kind,
        );
      }
    };
    bits(12 + 70 * hard, 'mist');
    bits(20 + 130 * hard, 'grain');
    bits(20 + 90 * hard, 'glint');
    bits(34 * hard * r.powder, 'lump');
  }

  /** What a branch lets go beside the rider: `side` right positive. */
  bough(side: number, hard: number, r: Throwing, awayM = 0.35): void {
    const rx = -Math.cos(r.heading) * side;
    const rz = Math.sin(r.heading) * side;
    for (let i = 0; i < 14 + 46 * hard; i++) {
      const out = awayM + Math.random() * 0.9;
      const fine = i % 3 === 0;
      this.toss(
        r.x + rx * out, r.y + some(1, 2.7), r.z + rz * out,
        r.vx * 0.2 + some(-0.5, 0.5), some(-1, -0.2), r.vz * 0.2 + some(-0.5, 0.5),
        fine ? 0.22 : some(0.01, 0.02), fine ? 'mist' : 'glint',
      );
    }
  }

  /** A gust lets the snow down off a tree, on the side that faces `way`: a veil of it, crystals through it. */
  shed({ x, y, z, reach, heightM }: { x: number; y: number; z: number; reach: number; heightM: number }, way: number): void {
    const top = Math.min(some(3.5, 7), heightM * 0.85);
    for (let i = 0; i < 110; i++) {
      const round = way + some(-1, 1);
      // Lower branches stand further out.
      const down = Math.random();
      const out = (reach + 0.9) * (0.35 + 0.75 * down);
      const fine = i % 2 === 0;
      this.toss(
        x + Math.sin(round) * out, y + top * (1 - 0.7 * down), z + Math.cos(round) * out,
        some(-0.3, 0.3), some(-2.6, -0.4), some(-0.3, 0.3), fine ? some(0.35, 0.65) : some(0.016, 0.032), fine ? 'mist' : 'glint',
      );
      // The load of a branch comes down in pieces with it.
      if (i % 6 === 0)
        this.toss(x + Math.sin(round) * out, y + top * (1 - 0.7 * down), z + Math.cos(round) * out, some(-0.5, 0.5), some(-3, -1), some(-0.5, 0.5), lump(), 'lump');
    }
  }

  /** A pole touched in on one side. */
  pole(side: number, r: Throwing): void {
    const x = r.x + Math.sin(r.heading) * 0.5 - Math.cos(r.heading) * side * 0.45;
    const z = r.z + Math.cos(r.heading) * 0.5 + Math.sin(r.heading) * side * 0.45;
    for (let i = 0; i < 12; i++)
      this.toss(
        x, r.y + 0.03, z, r.vx * 0.3 + some(-0.7, 0.7), some(0.5, 1.7), r.vz * 0.3 + some(-0.7, 0.7),
        i < 3 ? 0.2 : some(0.01, 0.025), i < 3 ? 'mist' : 'grain',
      );
  }

  /** One breath out into the cold, `hard` 0 to 1, from `mouthM` metres up. */
  breathe(hard: number, r: Throwing, mouthM = 1.5, aheadM = 0.28): void {
    const fx = Math.sin(r.heading);
    const fz = Math.cos(r.heading);
    for (let i = 0; i < 4 + 5 * hard; i++) {
      const puff = some(0.3, 0.9) * (1 + hard);
      this.toss(r.x + fx * aheadM, r.y + mouthM, r.z + fz * aheadM, r.vx + fx * puff, some(0.1, 0.35), r.vz + fz * puff, 0.09, 'mist');
    }
  }

  /** Crystals hanging in clear cold air, ahead of the eye. */
  glitter(dt: number, eye: { x: number; y: number; z: number }, heading: number): void {
    this.glitterDue += 55 * dt;
    for (; this.glitterDue >= 1; this.glitterDue -= 1) {
      const way = heading + some(-0.7, 0.7);
      const far = some(3, 15);
      this.toss(
        eye.x + Math.sin(way) * far, eye.y + some(-1.6, 2.6), eye.z + Math.cos(way) * far,
        some(-0.2, 0.2), some(-0.4, 0.1), some(-0.2, 0.2), some(0.007, 0.012), 'glint',
      );
    }
  }
}
