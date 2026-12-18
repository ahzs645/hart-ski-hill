/** The buffers and detail a phone can change without rebuilding the hill. */
export interface RideDetail {
  ratio: number;
  nearM: number;
  farM: number;
  shadowSize: number;
  contactShading: boolean;
  reduceEffects: boolean;
}

const levels: readonly RideDetail[] = [
  { ratio: 1, nearM: 45, farM: 550, shadowSize: 1024, contactShading: false, reduceEffects: true },
  { ratio: 1.25, nearM: 55, farM: 700, shadowSize: 1024, contactShading: false, reduceEffects: false },
  { ratio: 1.5, nearM: 70, farM: 900, shadowSize: 2048, contactShading: false, reduceEffects: false },
  { ratio: 1.75, nearM: 85, farM: 1050, shadowSize: 2048, contactShading: false, reduceEffects: false },
  { ratio: 2, nearM: 100, farM: 1200, shadowSize: 2048, contactShading: false, reduceEffects: false },
  { ratio: 2.25, nearM: 110, farM: 1350, shadowSize: 2048, contactShading: true, reduceEffects: false },
  { ratio: 2.5, nearM: 120, farM: 1500, shadowSize: 2048, contactShading: true, reduceEffects: false },
];
const START = 2;
export const MOBILE_START = levels[START];
export const MOBILE_FARTHEST_M = levels[levels.length - 1].farM;

/** Bound the multisampled scene and its finishing passes even on a large tablet. */
export function mobilePixelRatio(detail: RideDetail, width: number, height: number, deviceRatio: number): number {
  return Math.min(deviceRatio, detail.ratio, Math.sqrt(2_250_000 / (width * height)));
}

/**
 * Measure animation frame intervals. Simulation dt is clamped and can be slowed for a replay.
 * Two bad seconds can drop a step. Require five good ones to try the next, and hold
 * off retrying an expensive step even if the one below it is perfectly smooth.
 */
export class RideQuality {
  private level = START;
  private previous?: number;
  private elapsed = 0;
  private frames = 0;
  private late = 0;
  private slow = 0;
  private fast = 0;
  private readonly retryAt = levels.map(() => -Infinity);

  constructor(readonly mobile: boolean) {}

  get detail(): RideDetail | undefined {
    return this.mobile ? levels[this.level] : undefined;
  }

  /** Restart sampling after a pause, a resize or a change of mode, retaining the chosen quality. */
  reset(): void {
    this.previous = undefined;
    this.elapsed = this.frames = this.late = this.slow = this.fast = 0;
  }

  sample(now: number): 'lower' | 'raise' | undefined {
    const duration = now - (this.previous ?? now);
    if (duration > 1000 || duration <= 0) {
      this.reset();
      this.previous = now;
      return;
    }
    this.previous = now;
    this.elapsed += duration;
    this.frames++;
    if (duration > 24) this.late++;
    if (this.elapsed < 1000) return;

    const mean = this.elapsed / this.frames;
    const late = this.late / this.frames;
    this.elapsed = this.frames = this.late = 0;
    // Preserve the desktop renderer's existing two-second, 22 ms threshold.
    if (!this.mobile) {
      this.slow = mean > 22 ? this.slow + 1 : 0;
      if (this.slow < 2) return;
      this.slow = 0;
      return 'lower';
    }
    this.slow = mean > 21 || late > 0.18 ? this.slow + 1 : 0;
    this.fast = mean < 18 && late <= 0.05 ? this.fast + 1 : 0;
    if (this.slow >= 2 || (mean > 36 && late > 0.5)) {
      this.slow = 0;
      if (this.level === 0) return;
      // Recover promptly from a busy patch. If a step fails again within a minute
      // of its last retry, spend longer at the setting the device can sustain.
      const repeated = now - this.retryAt[this.level] < 60_000;
      this.retryAt[this.level] = now + (repeated ? 45_000 : 12_000);
      this.level--;
      return 'lower';
    }
    if (this.fast >= 5 && this.level < levels.length - 1 && now >= this.retryAt[this.level + 1]) {
      this.fast = 0;
      this.level++;
      return 'raise';
    }
  }
}
