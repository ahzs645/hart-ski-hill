/**
 * How hard the rider is working, and so how they breathe: slow standing about, fast and deep at the bottom of a hard
 * run, held in the air and let go at the landing. The ride hears each breath (`audio.ts`) and sees it in cold air
 * (`SnowThrown.breathe`) from the same plan. Numbers only, and nothing random: a replay breathes as the ride did.
 */

export interface Working {
  speed: number;
  /** What the legs carry, body weights. */
  weight: number;
  /** The edge in the snow, -1 to 1, and how far it is driven over. */
  bite: number;
  deep: number;
  tuck: number;
  /** Pushing along the flat. */
  push: boolean;
  /** Off the snow and not on a lift. */
  aloft: boolean;
  /** Sat on a lift or lying in the snow. */
  resting: boolean;
}

/** Breathed in, breathed out, or blown out short, as after a landing; `hard` 0 to 1. */
export interface Breath {
  kind: 'in' | 'out' | 'puff';
  hard: number;
}

/** One breath in and out, seconds: standing still, and at the end of a hard run. */
const CYCLE_S = [4.4, 1.45] as const;
/** Held in the air at the most this long, seconds. */
const HELD_S = 2.6;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** What the work asks of the lungs, 0 to 1. */
export function asked(w: Working): number {
  if (w.resting) return 0.04;
  const pace = clamp(w.speed / 26, 0, 1);
  const legs = Math.abs(w.bite) * (0.55 + 0.45 * w.deep) * Math.min(1, w.speed / 10) + 0.35 * Math.max(0, w.weight - 1);
  return clamp(0.08 + 0.26 * pace + 0.62 * legs + 0.14 * w.tuck * pace + (w.push ? 0.75 : 0), 0, 1);
}

export class Breathing {
  /** 0 at rest to 1 out of breath: up over a quarter of a minute's work, down more slowly. */
  effort = 0.08;
  private wait = 1.2;
  private out = false;
  private held = 0;

  step(dt: number, w: Working): Breath | null {
    const want = asked(w);
    this.effort += (want - this.effort) * (1 - Math.exp(-(want > this.effort ? 0.13 : 0.055) * dt));
    if (w.aloft && this.held < HELD_S) {
      this.held += dt;
      return null;
    }
    const landed = this.held > 0.45 && !w.aloft;
    this.held = w.aloft ? this.held : 0;
    this.wait -= dt;
    if (landed) {
      // What was held goes at once.
      this.out = false;
      this.wait = 0.7;
      return { kind: 'puff', hard: clamp(0.45 + this.effort, 0, 1) };
    }
    if (this.wait > 0) return null;
    const cycle = mix(CYCLE_S[0], CYCLE_S[1], this.effort ** 0.8);
    // Out longer than in, the more so at rest.
    this.wait = cycle * (this.out ? 0.56 : 0.44);
    const kind = this.out ? 'out' : 'in';
    this.out = !this.out;
    return { kind, hard: this.effort };
  }
}
