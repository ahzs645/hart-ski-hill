/**
 * The sound of riding on snow, all synthesised: wind at each ear, the bases running, the scrape of
 * the edges on the side the snow goes, the snow cut loose and sifting back, cold snow creaking under
 * load, poles, branches, trunks going by, and landings. Every voice runs all the time at zero and is
 * opened by what the rider does, so nothing clicks and nothing is made while riding but one-shots.
 *
 * Ported from Cold Smoke's `18_sound.js` (MIT, Copyright (c) 2026 Huisky; NOTICE.md): its noise
 * materials and filters, mixed here for this ride’s own physics. Its music is not here.
 */

import type { TreeHit } from './riding';

const PI = Math.PI;
const TAU = PI * 2;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const sat = (v: number) => clamp(v, 0, 1);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => {
  const t = sat((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const damp = (v: number, to: number, rate: number, dt: number) => to + (v - to) * Math.exp(-rate * dt);

/** A small seeded generator: the noise is the same on every visit. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What the ride is doing, for the ear. */
export interface SnowState {
  /** m/s. */
  speed: number;
  /** Rider velocity relative to this gust, including the fall through the air, m/s. */
  airSpeed?: number;
  /** On the snow. */
  contact: boolean;
  /** The push of the turn, in body weights: right turns positive. */
  lateral: number;
  /** Gear across the travel, 0 to 1. */
  skid: number;
  /** What the legs carry, in body weights. */
  load: number;
  /** 0 on a groomed run, 1 in powder. */
  powder: number;
  /** Firmness of the packed snow under the edges, 0 to 1. */
  firm: number;
  /** 0 to 1. */
  tuck: number;
  /** The edge in the snow, radians over: right positive. */
  edge: number;
  /** Among trees, 0 to 1. */
  forest: number;
  /** How hard the weather blows: 1 a still day. */
  wind: number;
}

/** Still and off the snow. Only the mountain is heard. */
export const STILL: SnowState = {
  speed: 0, contact: false, lateral: 0, skid: 0, load: 1, powder: 0, firm: 0.4, tuck: 0, edge: 0, forest: 0, wind: 1,
};

type Param = { param: AudioParam; value: number };

interface Material {
  white: AudioBuffer;
  pink: AudioBuffer;
  sand: AudioBuffer;
  patter: AudioBuffer;
  slow: AudioBuffer;
  creak: AudioBuffer;
  chirps: AudioBuffer[];
  poles: AudioBuffer[];
  rustles: AudioBuffer[];
  wood: AudioBuffer;
  snap: AudioBuffer;
}

/** The rate the noise is made at: a context at another rate resamples it. */
const RATE = 48000;

/**
 * A few seconds of each kind of noise. It takes about a tenth of a second in all, so it comes a piece at a time
 * (`prepareSnowSound`) and needs no audio context, which a browser gives only after a click or key.
 */
function* materialSteps(): Generator<void, Material> {
  const sr = RATE;
  const rnd = random(90210);
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.7320508;
  const long = Math.round(sr * 3);
  const buffer = (channels: number, length: number, fill: (d: Float32Array, channel: number) => void) => {
    const b = new AudioBuffer({ numberOfChannels: channels, length, sampleRate: sr });
    for (let c = 0; c < channels; c++) fill(b.getChannelData(c), c);
    return b;
  };

  const white = buffer(2, long, (d) => {
    for (let i = 0; i < d.length; i++) d[i] = gauss() * 0.25;
  });
  yield;
  // Pink (Kellet's filter bank), its end faded into its start so the loop has no seam.
  const pink = buffer(2, Math.round(sr * 4), (d) => {
    const n = d.length;
    const fade = Math.round(sr * 0.05);
    const x = new Float32Array(n + fade);
    let [b0, b1, b2, b3, b4, b5, b6] = [0, 0, 0, 0, 0, 0, 0];
    for (let i = -4000; i < n + fade; i++) {
      const w = gauss();
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      if (i >= 0) x[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.055;
      b6 = w * 0.115926;
    }
    for (let i = 0; i < n; i++) {
      const k = ((i / fade) * PI) / 2;
      d[i] = i < fade ? x[i] * Math.sin(k) + x[n + i] * Math.cos(k) : x[i];
    }
  });
  yield;
  // Sand: pink whose loudness wanders many times a second, as gear finds harder and softer snow.
  const sand = buffer(2, long, (d, c) => {
    const steps = 3 * 70;
    const nodes = Float32Array.from({ length: steps + 1 }, () => clamp(gauss(), -2, 2));
    nodes[steps] = nodes[0];
    const src = pink.getChannelData(c);
    const from = c ? 7919 : 104729;
    for (let i = 0; i < long; i++) {
      const x = (i / long) * steps;
      const k = Math.floor(x);
      const u = (x - k) ** 2 * (3 - 2 * (x - k));
      d[i] = src[(i + from) % src.length] * 1.4 * Math.exp(0.24 * lerp(nodes[k], nodes[k + 1], u));
    }
    const fade = Math.round(sr * 0.05);
    for (let i = 0; i < fade; i++) {
      const k = ((i / fade) * PI) / 2;
      d[i] = d[i] * Math.sin(k) + src[(long + i + from) % src.length] * 1.4 * Math.exp(0.24 * nodes[0]) * Math.cos(k);
    }
  });
  yield;
  // Patter: sparse grains, snow coming back down.
  const patter = buffer(2, long, (d) => {
    const decay = Math.exp(-1 / (sr * 0.0011));
    let e = 0;
    for (let i = 0; i < long; i++) {
      if (rnd() < 560 / sr) e += rnd() ** 3 * 1.7;
      e *= decay;
      d[i] = gauss() * e * 0.55;
    }
  });
  // Slow random curves for gusts and buffeting, played back at a hundred-odd samples a second.
  const slow = buffer(2, 4096, (d) => {
    let amp = 1;
    let total = 0;
    for (let period = 128; period >= 4; period >>= 1) {
      const steps = 4096 / period;
      const nodes = Float32Array.from({ length: steps + 1 }, () => rnd() * 2 - 1);
      nodes[steps] = nodes[0];
      for (let i = 0; i < 4096; i++) {
        const k = Math.floor(i / period);
        const f = i / period - k;
        d[i] += amp * lerp(nodes[k], nodes[k + 1], f * f * (3 - 2 * f));
      }
      total += amp * amp;
      amp *= 0.8;
    }
    const scale = 1 / Math.sqrt(total / 3);
    for (let i = 0; i < 4096; i++) d[i] *= scale;
  });

  yield;
  // ---- cold snow creaking: clicks as grains break, then a squeal falling as the snow locks
  const ring = (d: Float32Array, at: number, hz: number, q: number, amp: number) => {
    const tau = (q / (PI * hz)) * sr;
    const length = Math.min(d.length - at, Math.round(tau * 6));
    const phase = rnd() * TAU;
    for (let j = 0; j < length; j++) d[at + j] += amp * Math.exp(-j / tau) * (Math.sin((TAU * hz * j) / sr + phase) + 0.5 * gauss());
  };
  const click = (d: Float32Array, at: number, amp: number) => {
    if (at < 0 || at >= d.length - 600) return;
    ring(d, at, lerp(340, 700, rnd()), 1.6, amp * 1.5);
    ring(d, at, lerp(900, 1700, rnd()), 2.2, amp * 0.7);
    ring(d, at, lerp(2400, 4000, rnd()), 2.6, amp * 0.35);
    ring(d, at, lerp(5500, 8500, rnd()), 3, amp * 0.2);
  };
  const squeal = (d: Float32Array, at: number, seconds: number, from: number, to: number, amp: number) => {
    const length = Math.round(seconds * sr);
    const tail = Math.round(sr * 0.02);
    const q = 1 / 4.6;
    let [l1, b1, l2, b2, l3, b3, wobble] = [0, 0, 0, 0, 0, 0, 0];
    for (let j = 0; j < length + tail && at + j < d.length; j++) {
      const x = j / length;
      const env = j < length ? Math.min(1, j / (sr * 0.007)) * Math.min(1, (length - j) / (sr * 0.028)) : 0;
      wobble += (gauss() * 0.9 - wobble) * 0.004;
      const hz = from * (to / from) ** Math.min(1, x * x * 0.4 + x * 0.6) * (1 + wobble);
      const push = env * (gauss() * 0.22 + (rnd() < 420 / sr ? (rnd() * 2 - 1) * 9 : 0));
      const f1 = 2 * Math.sin((PI * hz) / sr);
      const f2 = 2 * Math.sin((PI * Math.min(hz * 1.85, sr * 0.16)) / sr);
      const f3 = 2 * Math.sin((PI * hz * 0.52) / sr);
      l1 += f1 * b1;
      b1 += f1 * (push - l1 - q * b1);
      l2 += f2 * b2;
      b2 += f2 * (push - l2 - q * b2);
      l3 += f3 * b3;
      b3 += f3 * (push - l3 - 0.5 * b3);
      d[at + j] += amp * (b1 + 0.5 * b2 + 0.7 * b3 + push * 0.07);
    }
  };
  const peakOf = (d: Float32Array) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  const creak = buffer(1, Math.round(sr * 6), (d) => {
    let t = 0.02;
    while (t < 5.75) {
      const big = rnd() < 0.36;
      const loud = 0.35 + 0.65 * rnd();
      let at = t;
      for (let k = 0, n = 1 + Math.floor(rnd() * (big ? 4 : 3)); k < n; k++) {
        click(d, Math.round(at * sr), loud * (0.15 + 0.85 * rnd() ** 2) * 0.55);
        at += 0.006 + 0.04 * rnd() * rnd();
      }
      if (big) {
        const seconds = 0.05 + 0.1 * rnd();
        squeal(d, Math.round(at * sr), seconds, lerp(1300, 2100, rnd()), lerp(520, 850, rnd()), loud * 0.2);
        at += seconds;
      }
      t = at + 0.03 + 0.2 * rnd() * rnd();
    }
    // Between the creaks the crust never quite stops ticking.
    for (let at = 0.01; at < 5.95; at += -Math.log(1 - rnd() * 0.999) / 55) click(d, Math.round(at * sr), 0.012 + 0.16 * rnd() ** 4);
    const peak = peakOf(d);
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh((d[i] / peak) * 3.2) * 0.8;
  });
  yield;
  const chirps = [0, 1, 2, 3].map((v) =>
    buffer(1, Math.round(sr * 0.5), (d) => {
      let at = 0.004;
      for (let k = 0, n = 2 + Math.floor(rnd() * 3); k < n; k++) {
        click(d, Math.round(at * sr), 0.5 + 0.5 * rnd());
        at += 0.014 + 0.024 * rnd();
      }
      squeal(d, Math.round(at * sr), 0.11 + 0.05 * v, lerp(1600, 2200, rnd()), lerp(480, 700, rnd()), 0.34);
      const peak = peakOf(d);
      for (let i = 0; i < d.length; i++) d[i] = Math.tanh((d[i] / peak) * 2.6) * 0.8;
    }),
  );
  yield;
  // A pole's basket in cold snow: the crust ticks, the grains crunch, the pack gives one dull knock.
  const poles = [0, 1, 2, 3].map(() =>
    buffer(1, Math.round(sr * 0.1), (d) => {
      const start = Math.round(sr * 0.002);
      click(d, start, 0.5 + 0.3 * rnd());
      const decay = Math.exp(-1 / (sr * 0.0006));
      const high = Math.exp((-TAU * 700) / sr);
      const grainLow = 1 - Math.exp((-TAU * 4200) / sr);
      const knockLow = 1 - Math.exp((-TAU * lerp(230, 330, rnd())) / sr);
      let [e, hp, last, grain, k1, k2] = [0, 0, 0, 0, 0, 0];
      for (let i = start; i < d.length; i++) {
        const t = (i - start) / sr;
        if (rnd() < (2600 * Math.exp(-t / 0.016) + 100) / sr) e += rnd() ** 2 * 1.3;
        e *= decay;
        const w = gauss() * e * Math.exp(-t / 0.03);
        hp = high * (hp + w - last);
        last = w;
        grain += grainLow * (hp - grain);
        k1 += knockLow * (gauss() - k1);
        k2 += knockLow * (k1 - k2);
        d[i] += grain * 1.5 + k2 * 3.6 * Math.exp(-t / 0.011) * Math.min(1, t / 0.0015);
      }
      const peak = peakOf(d);
      const fade = Math.round(sr * 0.012);
      for (let i = 0; i < d.length; i++) d[i] = (d[i] / peak) * Math.min(1, (d.length - 1 - i) / fade);
    }),
  );
  yield;
  // Branches dragged across a jacket: a swish, needle tips flicking off it, twigs, then their snow falling.
  const rustles = [0, 1, 2, 3].map(() => {
    const drag = 0.22 + 0.12 * rnd();
    const top = 0.05 + 0.04 * rnd();
    return buffer(2, Math.round(sr * 1.1), (d, c) => {
      const tip = Math.exp(-1 / (sr * 0.0005));
      const high = Math.exp((-TAU * 1800) / sr);
      const low = 1 - Math.exp((-TAU * 1300) / sr);
      const bass = Math.exp((-TAU * 500) / sr);
      let [e, hp, last, s1, s2, swish, lastSwish, fallen] = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        const env = t < top ? t / top : Math.exp(-(t - top) / drag);
        if (rnd() < (900 * env * env + 6) / sr) e += rnd() ** 2 * 1.4;
        e *= tip;
        const w = gauss() * e;
        hp = high * (hp + w - last);
        last = w;
        s1 += low * (gauss() - s1);
        s2 += low * (s1 - s2);
        swish = bass * (swish + s2 - lastSwish);
        lastSwish = s2;
        if (t > 0.15 && rnd() < (110 * Math.exp(-(t - 0.15) / 0.3) * (c ? 0.8 : 1)) / sr) fallen += rnd() ** 3 * 1.6;
        fallen *= tip;
        d[i] += hp * 1.1 + swish * 2.4 * env ** 1.5 + gauss() * fallen * 0.5;
      }
      for (let k = 0, n = 1 + Math.floor(rnd() * 3); k < n; k++)
        click(d, Math.round(sr * (0.03 + 0.4 * rnd())), (0.25 + 0.35 * rnd()) * (c === k % 2 ? 1 : 0.6));
      const peak = peakOf(d);
      const fade = Math.round(sr * 0.05);
      for (let i = 0; i < d.length; i++) d[i] = Math.tanh((d[i] / peak) * 1.8) * 0.8 * Math.min(1, (d.length - i) / fade);
    });
  });
  yield;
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
  return { white, pink, sand, patter, slow, creak, chirps, poles, rustles, wood, snap };
}

let making: Generator<void, Material> | null = null;
let made: Material | null = null;

/** The noise, finished now if it is not yet. */
function material(): Material {
  making ??= materialSteps();
  while (!made) {
    const step = making.next();
    if (step.done) made = step.value;
  }
  return made;
}

/** Makes the noise while nothing else is going on, so the first click or key of a ride does not wait for it. */
export function prepareSnowSound(): void {
  if (made || making || typeof AudioBuffer === 'undefined') return;
  making = materialSteps();
  const idle = (work: () => void) =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(work, { timeout: 500 }) : setTimeout(work, 50);
  const piece = () => {
    if (made || !making) return;
    const step = making.next();
    if (step.done) made = step.value;
    else idle(piece);
  };
  idle(piece);
}

/** The instrument: built once on a context, then told each frame what the rider is doing. */
export class SnowSound {
  private readonly material: Material;
  private readonly bus: GainNode;
  private powder = 0;
  private readonly h: Record<string, Param> = {};
  private readonly thump: { osc: OscillatorNode; gain: GainNode };
  private readonly crunch: GainNode;
  private readonly sift: { gain: GainNode; pan: StereoPannerNode };
  private readonly passing: { filter: BiquadFilterNode; gain: GainNode }[] = [];
  private last = 0;
  private loadSlow = 1;
  private scrapeSlow = 0;
  private scrapeFall = 0;
  private spraySide = 0;
  private contact = 0;
  private loadWas = 1;
  private chirpedAt = -1;
  private turn = 0;

  constructor(private readonly ctx: BaseAudioContext, to: AudioNode) {
    const m = (this.material = material());
    // The slow curves are played far below their own rate: so many of their samples a second.
    const sr = RATE;
    const gain = (v = 0) => new GainNode(ctx, { gain: v });
    const filter = (type: BiquadFilterType, frequency: number, Q = 0.707, g = 0) => new BiquadFilterNode(ctx, { type, frequency, Q, gain: g });
    const loop = (buffer: AudioBuffer, playbackRate = 1, from = 0) => {
      const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate, loop: true });
      source.start(0, from);
      return source;
    };
    const chain = (...nodes: AudioNode[]) => nodes.reduce((a, b) => a.connect(b));
    const pan = () => new StereoPannerNode(ctx);
    const hold = (name: string, param: AudioParam) => {
      this.h[name] = { param, value: NaN };
    };

    // One compressor over the lot, so a landing or a hard scrape never clips.
    const squeeze = new DynamicsCompressorNode(ctx, { threshold: -15, knee: 10, ratio: 3.5, attack: 0.004, release: 0.16 });
    const bus = (this.bus = gain(1));
    chain(bus, squeeze, to);

    // ---- wind: a rumble that beats on each ear by itself, reaching higher the faster it blows
    const pink = loop(m.pink, 1, 0.2);
    const white = loop(m.white, 1, 0.4);
    const shelf = filter('highshelf', 230, 0.7, -7);
    const low1 = filter('lowpass', 260, 0.6);
    const low2 = filter('lowpass', 290, 1);
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    const beat = loop(m.slow, 150 / sr);
    const quick = filter('highpass', 3);
    const beatSplit = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const windGain = gain();
    const windPan = pan();
    chain(pink, filter('highpass', 42, 0.7), shelf, low1, low2, split);
    chain(beat, quick, beatSplit);
    for (const ear of [0, 1]) {
      const g = gain(1);
      const depth = gain(0.3);
      split.connect(g, ear);
      beatSplit.connect(depth, ear);
      depth.connect(g.gain);
      g.connect(merge, 0, ear);
      hold(`beat${ear}`, depth.gain);
    }
    chain(merge, windGain, windPan, bus);
    hold('windLow1', low1.frequency);
    hold('windLow2', low2.frequency);
    hold('windShelf', shelf.gain);
    hold('wind', windGain.gain);
    hold('windPan', windPan.pan);
    hold('beatRate', beat.playbackRate);
    // The mountain's own air, heard standing still, on slow gusts of its own.
    const far = gain();
    const gust = gain(1);
    const gustDepth = gain(0.42);
    chain(pink, filter('bandpass', 620, 0.55), filter('lowpass', 2400, 0.6), gust, far, bus);
    chain(loop(m.slow, 7 / sr, 2600 / sr), gustDepth);
    gustDepth.connect(gust.gain);
    hold('mountain', far.gain);
    // A thin whistle when it is fast.
    const whistle = filter('bandpass', 900, 6);
    const whistleGain = gain();
    chain(white, whistle, whistleGain, bus);
    hold('whistleHz', whistle.frequency);
    hold('whistle', whistleGain.gain);

    // ---- the bases running, and the edges
    const sand = loop(m.sand, 1, 0.1);
    const sand2 = loop(m.sand, 1.13, 1.7);
    const glideHigh = filter('highpass', 1300, 0.6);
    const glideLow = filter('lowpass', 13000, 0.6);
    const glide = gain();
    chain(sand, glideHigh, glideLow, glide, bus);
    hold('glide', glide.gain);
    hold('glideHigh', glideHigh.frequency);
    hold('glideLow', glideLow.frequency);
    hold('glideRate', sand.playbackRate);
    const band = filter('bandpass', 1300, 0.6);
    const peak = filter('peaking', 1250, 1.4, 3);
    const air = gain(0.5);
    const body = gain(0.5);
    const sum = gain(1);
    const edgeLow = filter('lowpass', 13000, 0.6);
    const rough = gain(1);
    const chatter = gain(0.1);
    const edge = gain();
    const edgePan = pan();
    chain(sand2, band, peak, sum);
    chain(sand2, filter('highpass', 3400, 0.7), filter('peaking', 10500, 1.4, 4), air, sum);
    chain(sand2, filter('bandpass', 250, 1.3), body, sum);
    chain(sum, edgeLow, rough, edge, edgePan, bus);
    chain(loop(m.slow, 520 / sr, 900 / sr), chatter);
    chatter.connect(rough.gain);
    hold('edge', edge.gain);
    hold('edgeRate', sand2.playbackRate);
    hold('edgeHz', band.frequency);
    hold('edgePeak', peak.frequency);
    hold('edgeLow', edgeLow.frequency);
    hold('edgeBody', body.gain);
    hold('edgeAir', air.gain);
    hold('edgePan', edgePan.pan);
    hold('chatter', chatter.gain);
    const loosePeak = filter('peaking', 7000, 0.9, 5);
    const loose = gain();
    const loosePan = pan();
    chain(sand, filter('highpass', 2600, 0.7), loosePeak, loose, loosePan, bus);
    hold('loose', loose.gain);
    hold('loosePan', loosePan.pan);
    hold('loosePeak', loosePeak.frequency);
    const patter = loop(m.patter, 1, 0.5);
    const back = gain();
    const backPan = pan();
    const backLow = filter('lowpass', 14000, 0.6);
    chain(patter, filter('highpass', 4200, 0.7), backLow, back, backPan, bus);
    hold('back', back.gain);
    hold('backPan', backPan.pan);
    hold('backLow', backLow.frequency);

    // ---- creak
    const creak = loop(m.creak);
    const creakPeak = filter('peaking', 1100, 0.8, 3);
    const creakGain = gain();
    const creakPan = pan();
    chain(creak, creakPeak, filter('peaking', 520, 0.8, 9), filter('highshelf', 6500, 0.7, 5), creakGain, creakPan, bus);
    hold('creak', creakGain.gain);
    hold('creakRate', creak.playbackRate);
    hold('creakPeak', creakPeak.frequency);
    hold('creakPan', creakPan.pan);

    // ---- voices opened for a moment
    const osc = new OscillatorNode(ctx, { frequency: 60 });
    this.thump = { osc, gain: gain() };
    chain(osc, this.thump.gain, bus);
    osc.start();
    this.crunch = gain();
    chain(white, filter('lowpass', 1500, 0.8), this.crunch, bus);
    this.sift = { gain: gain(), pan: pan() };
    chain(patter, filter('highpass', 2800, 0.7), this.sift.gain, this.sift.pan, bus);
    for (const side of [-0.8, 0.8]) {
      const f = filter('bandpass', 900, 1.1);
      const g = gain();
      chain(pink, f, g, new StereoPannerNode(ctx, { pan: side }), bus);
      this.passing.push({ filter: f, gain: g });
    }
  }

  /** Moves a parameter towards a value, and only when the value has changed. */
  private set(name: string, value: number, seconds = 0.045): void {
    const h = this.h[name];
    if (Math.abs(value - h.value) <= 0.006 * Math.max(Math.abs(value), Math.abs(h.value), 0.02)) return;
    h.value = value;
    h.param.setTargetAtTime(value, this.ctx.currentTime, seconds);
  }

  private static hit(param: AudioParam, at: number, peak: number, attack: number, hold: number, decay: number): void {
    param.cancelScheduledValues(at);
    param.setTargetAtTime(peak, at, attack);
    param.setTargetAtTime(0, at + hold, decay);
  }

  private play(buffer: AudioBuffer, loud: number, side: number, rate = 1, at = this.ctx.currentTime): void {
    const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: rate });
    source.connect(new GainNode(this.ctx, { gain: loud })).connect(new StereoPannerNode(this.ctx, { pan: clamp(side, -1, 1) })).connect(this.bus);
    source.start(at);
  }

  /** A different one of a set each time. */
  private next<T>(set: T[]): T {
    return set[this.turn++ % set.length];
  }

  update(s: SnowState): void {
    const t = this.ctx.currentTime;
    const dt = clamp(t - this.last, 0, 0.1);
    this.last = t;
    this.powder = s.powder;
    const v = s.speed;
    const fast = sat(v / 34);
    this.contact = damp(this.contact, s.contact ? 1 : 0, s.contact ? 40 : 28, dt);
    const on = this.contact;

    // ---- wind: the trees shut it out, a tuck slips through it
    const open = (1 - 0.55 * s.forest) * clamp(s.wind, 0.2, 3);
    const airSpeed = s.airSpeed ?? v;
    const rush = sat(airSpeed / 34);
    const reach = (260 + 840 * rush ** 1.1) * (1 + 0.12 * s.tuck);
    this.set('windLow1', reach, 0.06);
    this.set('windLow2', reach * 1.12, 0.06);
    this.set('windShelf', lerp(-7, -2, smooth(6, 28, airSpeed)), 0.06);
    this.set('wind', (0.045 * open + 1.65 * rush ** 2) * (1 - 0.25 * s.tuck) * (1 - 0.2 * s.forest), 0.08);
    const beating = (0.18 + 0.22 * rush) * (1 - 0.25 * s.tuck);
    this.set('beat0', beating, 0.2);
    this.set('beat1', beating, 0.2);
    this.set('beatRate', (70 + 4.6 * airSpeed) / RATE, 0.1);
    this.set('windPan', clamp(-s.edge * 0.22, -0.3, 0.3) * sat(v / 12), 0.15);
    this.set('mountain', 0.115 * open * lerp(1, 0.5, rush), 0.4);
    this.set('whistleHz', 650 + 800 * rush, 0.2);
    this.set('whistle', 0.22 * smooth(18, 34, airSpeed) * (1 - 0.5 * s.forest), 0.3);

    // ---- how hard the edges are moving snow
    this.loadSlow = damp(this.loadSlow, s.contact ? s.load : 0, 9, dt);
    const tilt = Math.tan(Math.min(Math.abs(s.edge), 1.1));
    const skid = sat(s.skid / 0.45);
    const hard = s.firm * (1 - s.powder);
    // The skis cut even in a clean carve. Washing sideways adds a lower, rougher scrape.
    // Apply speed once, here, so a slow turn still speaks above the running bases.
    const cut = 0.62 * tilt ** 1.3;
    const slide = 1.25 * s.skid * (0.4 + 0.6 * sat(tilt));
    const pressure = lerp(0.35, 1.25, sat(this.loadSlow / 1.8));
    const scrape = s.contact ? smooth(0.8, 12, v) * (cut + slide) * pressure * (0.6 + 0.6 * s.powder) : 0;
    this.set('glide', on * (0.02 + 0.3 * fast ** 1.15) * smooth(0.3, 2.5, v) * lerp(1, 0.6, s.powder) * lerp(0.55, 1.1, sat(this.loadSlow / 1.3)), 0.05);
    this.set('glideHigh', lerp(900, 1700, fast) * lerp(1, 0.5, s.powder), 0.1);
    this.set('glideLow', lerp(13000, 3600, s.powder * 0.9), 0.2);
    this.set('glideRate', 0.8 + 0.5 * fast, 0.2);
    const hz = lerp(1480, 920, skid) * (0.82 + 0.4 * fast + 0.22 * hard) * lerp(1, 0.6, s.powder);
    this.set('edge', on * 2.25 * sat(scrape * 0.85) ** 0.8 * lerp(1, 0.62, s.powder), 0.055);
    this.set('edgeRate', 0.78 + 0.66 * fast + 0.22 * skid, 0.08);
    this.set('edgeHz', hz, 0.06);
    this.set('edgePeak', hz * 0.96, 0.06);
    this.set('edgeLow', lerp(9600 + 3400 * hard, 3000, s.powder), 0.12);
    this.set('edgeBody', 0.12 + 0.22 * skid, 0.08);
    this.set('edgeAir', lerp(0.34 + 0.2 * hard, 0.09, s.powder), 0.12);
    this.set('chatter', 0.06 + skid * (0.08 + 0.2 * hard), 0.08);
    // A new edge bites before the rider finishes changing direction. Leave the last
    // spray on its own side while it settles, then build a fresh swish on the other.
    const side = -clamp(s.edge / 0.35, -1, 1) * sat(scrape * 5);
    this.scrapeFall = damp(this.scrapeFall, 0, s.contact ? 2.6 : 6, dt);
    if (scrape >= this.scrapeFall) {
      if (side * this.spraySide < 0) this.scrapeSlow = 0;
      this.spraySide = side;
      this.scrapeFall = scrape;
    }
    this.scrapeSlow = damp(this.scrapeSlow, scrape, 4, dt);
    this.set('edgePan', side * 0.5, 0.08);
    this.set('loosePan', side * 0.68, 0.08);
    this.set('backPan', this.spraySide * 0.6, 0.09);
    this.set('creakPan', side * 0.3, 0.1);
    this.set('loose', on * (0.34 * sat((scrape - this.scrapeSlow) * 2.2) ** 0.9 + 0.1 * sat(scrape * 0.8) ** 1.2 * lerp(0.6, 1.3, s.powder)), 0.025);
    this.set('loosePeak', lerp(7000, 3800, s.powder), 0.2);
    this.set('back', (0.3 * sat((this.scrapeFall - scrape) * 1.6) + 0.06 * sat(scrape) * on) * lerp(1, 0.5, s.powder), 0.05);
    this.set('backLow', lerp(14000, 5200, s.powder), 0.2);

    // ---- creak: load on cold packed snow, clearest when slow; a sudden load is a creak of its own
    const g = Math.abs(s.lateral);
    const press = sat((s.load - 1) * 0.9) * 0.6 + sat(tilt / 1.2) * 0.55 + sat((s.load - this.loadSlow) * 1.2) * 0.5;
    const slow = smooth(0.4, 3, v);
    this.set('creak', 0.18 * on * sat(press) * slow * lerp(1, 0.25, smooth(6, 20, v)) * hard, 0.04);
    this.set('creakRate', 0.85 + 0.55 * fast + 0.15 * sat(g), 0.1);
    this.set('creakPeak', lerp(1700, 900, sat(press)), 0.08);
    // Only a sudden compression on hard snow breaks the crust.
    if (s.contact && on > 0.6 && v > 1 && v < 24 && hard > 0.5 && dt > 0 && (s.load - this.loadWas) / dt > 16)
      this.chirp(0.1 * sat(press) * hard, side * 0.35, 0.95 + 0.4 * fast);
    this.loadWas = s.load;
  }

  private chirp(loud: number, side: number, rate: number): void {
    const t = this.ctx.currentTime;
    if (t - this.chirpedAt < 0.55) return;
    this.chirpedAt = t;
    this.play(this.next(this.material.chirps), loud, side, rate * (0.95 + 0.1 * Math.random()));
  }

  /** Snow packs under the legs, then scatters as they straighten. */
  pushOff(strength: number): void {
    const t = this.ctx.currentTime;
    const k = sat(strength);
    const lift = t + 0.07 * (1 + k);
    this.sift.pan.pan.setTargetAtTime(0, t, 0.012);
    SnowSound.hit(this.crunch.gain, t, (0.22 + 0.27 * k) * (1 - 0.45 * this.powder), 0.012, 0.045, 0.03);
    SnowSound.hit(this.sift.gain.gain, lift - 0.04, (0.08 + 0.17 * k) * (1 + this.powder), 0.015, 0.04, 0.085);
  }

  /** A landing drives the bases into the snow, with a sharper attack on hardpack. */
  land(impact: number): void {
    const t = this.ctx.currentTime;
    const k = sat(impact / 5.5);
    const { osc, gain } = this.thump;
    osc.frequency.cancelScheduledValues(t);
    osc.frequency.setValueAtTime(lerp(92, 128, k), t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.17);
    this.sift.pan.pan.setTargetAtTime(0, t, 0.01);
    SnowSound.hit(gain.gain, t, 0.38 * k, 0.004, 0.022, 0.075);
    SnowSound.hit(this.crunch.gain, t, k * (1 - 0.55 * this.powder), 0.003, 0.03, 0.055);
    SnowSound.hit(this.sift.gain.gain, t + 0.015, (0.24 + 0.2 * this.powder) * k, 0.012, 0.09, 0.17);
    this.chirpedAt = t;
  }

  /** A glancing tap stays dry. Hit squarely at speed and the wood cracks,
   * followed by the branches shaking and their snow coming down on that side. */
  trunk({ impact, side, bare }: TreeHit): void {
    const t = this.ctx.currentTime;
    const force = sat(impact / 15);
    const hard = smooth(2, 13, impact);
    const rate = (bare ? 1.15 : 1) * (1.16 - 0.32 * force + 0.06 * Math.abs(side));
    this.play(this.material.wood, 0.11 + 0.96 * force ** 0.9, side * 0.68, rate);
    this.play(this.material.snap, 0.04 + 0.72 * hard, side * 0.8, rate * 1.08, t + 0.006);
    if (hard > 0) {
      this.play(this.next(this.material.rustles), (bare ? 0.16 : 0.52) * hard, side * 0.58, 0.8 + 0.1 * force, t + 0.055);
      if (!bare) {
        this.sift.pan.pan.setTargetAtTime(side * 0.52, t, 0.035);
        SnowSound.hit(this.sift.gain.gain, t + 0.13, 0.24 * hard, 0.045, 0.12, 0.2);
      }
    }
    this.chirpedAt = t;
  }

  /** A fall on the snow. */
  knock(side = 0): void {
    const t = this.ctx.currentTime;
    const { osc, gain } = this.thump;
    osc.frequency.cancelScheduledValues(t);
    osc.frequency.setValueAtTime(70, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.2);
    SnowSound.hit(gain.gain, t, 0.4, 0.004, 0.03, 0.09);
    SnowSound.hit(this.crunch.gain, t, 1.4, 0.002, 0.04, 0.08);
    this.sift.pan.pan.setTargetAtTime(side * 0.5, t, 0.01);
    SnowSound.hit(this.sift.gain.gain, t + 0.05, 0.4, 0.03, 0.22, 0.32);
  }

  /** Among branches on one side: louder the deeper in, a little faster at speed. */
  brush(side: number, hard: number, speed: number): void {
    this.play(this.next(this.material.rustles), 0.12 + 0.31 * sat(hard), side * 0.55, (0.88 + 0.2 * sat(speed / 20)) * (0.94 + 0.12 * Math.random()));
  }

  /** One pole touched, on its side; both, never quite together, when pushing. */
  pole(side: number | null): void {
    const t = this.ctx.currentTime;
    if (side !== null) {
      this.play(this.next(this.material.poles), 0.2, side * 0.4);
      return;
    }
    const lead = Math.random() < 0.5 ? -1 : 1;
    this.play(this.next(this.material.poles), 0.16, lead * 0.34, 1, t);
    this.play(this.next(this.material.poles), 0.13, -lead * 0.34, 1, t + 0.006 + 0.01 * Math.random());
  }

  /** A trunk goes by close on one side: the air between it and the ear is squeezed for an instant. */
  pass(side: number, close: number, speed: number): void {
    const t = this.ctx.currentTime;
    const { filter, gain } = this.passing[side > 0 ? 1 : 0];
    const hz = 700 + 38 * speed;
    filter.frequency.cancelScheduledValues(t);
    filter.frequency.setValueAtTime(hz * 1.5, t);
    filter.frequency.exponentialRampToValueAtTime(hz * 0.7, t + 0.16);
    SnowSound.hit(gain.gain, t, 0.5 * sat(close) * smooth(7, 22, speed), 0.022, 0.035, 0.06);
  }
}
