/**
 * The recorded snow, wind and tree cues share Cold Smoke's mixer and limiter
 * (coldSmokeSound.ts, MIT, Copyright (c) 2026 Huisky). Its synthesis is the fallback.
 */
import { build, LEVEL, material, type SoundFrame, type SoundMaterial } from './coldSmokeSound';
import breaths from './breath.mp3?inline';
import { breathClips } from './breathClips';
import { decodeClips, decodePowder, PowderSound } from './powderSound';
import type { TreeHit } from './riding';

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const sat = (v: number) => clamp(v, 0, 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => {
  const t = sat((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const STILL: SoundFrame = {
  run: false, speed: 0, contact: false, lat: 0, skid: 0, load: 1, powder: 0,
  tuck: 0, lean: 0, edge: 0, ridge: 0, forest: 0, weatherWind: 1,
};

// Prepare the common device rate before any gesture. A device at another rate
// gets Cold Smoke's native-rate synthesis too, never a resampled copy.
const DEFAULT_RATE = 48000;

function* materialSteps(sampleRate: number) {
  const snow = yield* material({
    sampleRate,
    createBuffer: (numberOfChannels, length, rate) => new AudioBuffer({ numberOfChannels, length, sampleRate: rate }),
  });
  const { rnd, gauss, ring, click } = snow;
  const sr = sampleRate;
  const buffer = (channels: number, length: number, fill: (d: Float32Array, channel: number) => void) => {
    const b = new AudioBuffer({ numberOfChannels: channels, length, sampleRate: sr });
    for (let c = 0; c < channels; c++) fill(b.getChannelData(c), c);
    return b;
  };

  // A padded blow excites a few unevenly spaced modes in the wood. The higher
  // ones die first, leaving a short hollow knock under the splintering bark.
  const wood = buffer(1, Math.round(sr * 0.34), (d) => {
    for (const [hz, decay, weight] of [[98, 0.061, 0.68], [212, 0.047, 0.5], [362, 0.032, 0.38], [725, 0.016, 0.24], [1290, 0.009, 0.12]]) {
      const loss = Math.exp(-1 / (sr * decay));
      let amp = weight;
      for (let i = 0; i < d.length; i++, amp *= loss) d[i] += amp * Math.sin(TAU * hz * i / sr);
    }
    let grain = 0;
    for (let i = 0; i < d.length; i++) {
      grain += 0.12 * (gauss() - grain);
      d[i] = Math.min(1, i / (sr * 0.001)) * Math.tanh(d[i] + 1.6 * grain * Math.exp(-i / (sr * 0.042)));
    }
  });
  const snap = buffer(1, Math.round(sr * 0.18), (d) => {
    for (const [delay, level] of [[0.001, 1], [0.008, 0.65], [0.025, 0.42], [0.057, 0.25], [0.108, 0.14]]) {
      const at = Math.round(sr * delay);
      ring(d, at, lerp(470, 720, rnd()), 13, level);
      ring(d, at, lerp(1400, 2600, rnd()), 17, level * 0.6);
      click(d, at, 0.35 * level);
    }
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i]);
  });
  return { snow, wood, snap };
}

type Material = { snow: SoundMaterial; wood: AudioBuffer; snap: AudioBuffer };

let making: ReturnType<typeof materialSteps> | null = null;
let made: Material | null = null;
let rate = DEFAULT_RATE;

function advance(): void {
  const step = making?.next();
  if (step?.done) {
    made = step.value;
    making = null;
  }
}

function buffers(sampleRate: number): Material {
  if (rate !== sampleRate) {
    rate = sampleRate;
    making = null;
    made = null;
  }
  if (!made) making ??= materialSteps(rate);
  while (!made) advance();
  return made;
}

/** Makes the noise while nothing else is going on, so the first click or key of a ride does not wait for it. */
export function prepareSnowSound(): void {
  if (made || making || typeof AudioBuffer === 'undefined') return;
  making = materialSteps(rate);
  const idle = (work: () => void) =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(work, { timeout: 500 }) : setTimeout(work, 50);
  const piece = () => {
    advance();
    if (making) idle(piece);
  };
  idle(piece);
}

export class SnowSound {
  private readonly material: Material;
  readonly rig: ReturnType<typeof build>;
  private samples?: PowderSound;
  private breaths?: AudioBuffer;
  private loading = false;
  private windEnabled: boolean;
  private powder = 0;

  constructor(private readonly ctx: BaseAudioContext, quiet: boolean, wind = true) {
    this.material = buffers(ctx.sampleRate);
    this.rig = build(ctx, this.material.snow);
    this.windEnabled = wind;
    this.rig.wind.value = wind ? 1 : 0;
    this.rig.fade(quiet ? 0 : LEVEL, ctx.currentTime, 0.5);
  }

  async loadPowder(): Promise<void> {
    // Don't briefly play the synthesized wind on the first key press.
    this.loading = true;
    try {
      const buffer = await decodePowder(this.ctx);
      if (this.ctx.state === 'closed') return;
      this.samples = new PowderSound(this.rig.bus, buffer, this.windEnabled);
      this.rig.detachMotion();
    } finally {
      this.loading = false;
    }
  }

  /** Without them the rider breathes unheard. */
  async loadBreath(): Promise<void> {
    this.breaths = await decodeClips(this.ctx, breaths);
  }

  setWind(enabled: boolean): void {
    this.windEnabled = enabled;
    const gain = this.samples?.wind.gain ?? this.rig.wind;
    const t = this.ctx.currentTime;
    gain.cancelScheduledValues(t);
    gain.setValueAtTime(gain.value, t);
    gain.linearRampToValueAtTime(enabled ? 1 : 0, t + .035);
  }

  // Cold Smoke schedules each frame 12 ms ahead.
  private get now(): number {
    return this.ctx.currentTime + 0.012;
  }

  mute(quiet: boolean): void {
    this.rig.fade(quiet ? 0 : LEVEL, this.ctx.currentTime, quiet ? 0.025 : 0.15);
  }

  update(frame: Partial<SoundFrame>): void {
    if (this.loading) return;
    const state = { ...STILL, ...frame };
    this.powder = state.powder;
    (this.samples ?? this.rig).update(state, this.now);
  }

  pole(): void {
    (this.samples ?? this.rig).pole(this.now);
  }

  land(impact: number, airTime: number, across = 0): void {
    if (this.samples) this.samples.land(impact, airTime, this.now, across);
    else this.rig.land(impact, this.now);
  }

  knock(side: number): void {
    this.rig.brush(this.now, side, true);
  }

  brush(side: number, hard: number, speed: number): void {
    this.rig.rustle(this.now, side, 0.12 + 0.31 * sat(hard), speed);
  }

  pass(side: number, close: number, speed: number): void {
    this.rig.pass(this.now, side, 0.5 * sat(close) * smooth(7, 22, speed), speed);
  }

  /** In, out, or let go at a landing. Not two alike: `vary` 0 to 1 moves its pitch. */
  breath(kind: keyof typeof breathClips, loud: number, vary: number): void {
    if (!this.breaths) return;
    const [start, end] = breathClips[kind];
    const source = new AudioBufferSourceNode(this.ctx, { buffer: this.breaths, playbackRate: 0.93 + 0.16 * vary });
    source.connect(new GainNode(this.ctx, { gain: loud })).connect(this.rig.near);
    source.start(this.now, start, end - start);
  }

  /** Snow comes off a tree, on one side. */
  shed(side: number, loud: number): void {
    const k = sat(loud);
    if (this.samples) return this.samples.shed(clamp(side, -0.9, 0.9), k, this.now);
    const t = this.now;
    this.rig.siftPan.pan.setTargetAtTime(side * 0.7, t, 0.02);
    this.rig.hit(this.rig.sift, t, 0.22 * k, 0.09, 0.3, 0.4);
  }

  /** Ears full of snow, `deep` 0 to 1: all but the rider's own breath is dull, and clears in a second or so. */
  muffle(deep: number): void {
    const k = sat(deep);
    if (k < 0.05) return;
    // The blow itself is heard as it is.
    const t = this.now + 0.05;
    const { clear, shut } = this.rig;
    clear.cancelScheduledValues(t);
    shut.cancelScheduledValues(t);
    clear.setTargetAtTime(1 - 0.94 * k, t, 0.02);
    shut.setTargetAtTime(k, t, 0.02);
    clear.setTargetAtTime(1, t + 0.25 + 0.4 * k, 0.28);
    shut.setTargetAtTime(0, t + 0.25 + 0.4 * k, 0.28);
  }

  private play(buffer: AudioBuffer, loud: number, side: number, rate = 1, at = this.now): void {
    const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: rate });
    source.connect(new GainNode(this.ctx, { gain: loud })).connect(new StereoPannerNode(this.ctx, { pan: clamp(side, -1, 1) })).connect(this.rig.bus);
    source.start(at);
  }

  /** Snow packs under the legs, then scatters as they straighten. */
  pushOff(strength: number): void {
    if (this.samples) return this.samples.pushOff(strength, this.now);
    const t = this.now;
    const k = sat(strength);
    const lift = t + 0.07 * (1 + k);
    this.rig.siftPan.pan.setTargetAtTime(0, t, 0.012);
    this.rig.hit(this.rig.crunch, t, (0.22 + 0.27 * k) * (1 - 0.45 * this.powder), 0.012, 0.045, 0.03);
    this.rig.hit(this.rig.sift, lift - 0.04, (0.08 + 0.17 * k) * (1 + this.powder), 0.015, 0.04, 0.085);
  }

  /** A glancing tap stays dry. Hit squarely at speed and the wood cracks,
   * followed by the branches shaking and their snow coming down on that side. */
  trunk({ impact, side, bare }: TreeHit): void {
    const t = this.now;
    const force = sat(impact / 15);
    const hard = smooth(2, 13, impact);
    const rate = (bare ? 1.15 : 1) * (1.16 - 0.32 * force + 0.06 * Math.abs(side));
    this.play(this.material.wood, 0.11 + 0.96 * force ** 0.9, side * 0.68, rate);
    this.play(this.material.snap, 0.04 + 0.72 * hard, side * 0.8, rate * 1.08, t + 0.006);
    if (hard > 0) {
      this.rig.rustle(t + 0.055, side, (bare ? 0.16 : 0.52) * hard, impact);
      if (!bare) {
        this.rig.siftPan.pan.setTargetAtTime(side * 0.52, t, 0.035);
        this.rig.hit(this.rig.sift, t + 0.13, 0.24 * hard, 0.045, 0.12, 0.2);
      }
    }
  }
}
