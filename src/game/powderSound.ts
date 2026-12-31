/** Soft powder. The CC0 recordings and how to rebuild them are in NOTICE.md; the echoes off the trees and the snow
 * coming off one are written after First Tracks (src/audio/forest.py), Copyright (c) 2026 Robin Witzner, MIT: NOTICE.md. */
import type { SoundFrame } from './coldSmokeSound';
import bank from './powder.mp3?inline';
import { clips } from './powderClips';

const sat = (x: number) => Math.max(0, Math.min(1, x));
type Clip = (typeof clips)[keyof typeof clips];

export const decodePowder = (ctx: BaseAudioContext) => decodeClips(ctx, bank);

/** Both Vite and the offline Field WebView bundle the same data URI. */
export async function decodeClips(ctx: BaseAudioContext, uri: string): Promise<AudioBuffer> {
  const bytes = Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), c => c.charCodeAt(0));
  return ctx.decodeAudioData(bytes.buffer);
}

/** Ground wind fades in over 25–50 km/h and ducks under a loaded edge or brake.
 * In flight only the upper rush swells. Lifts and rails aren't jumps. */
export function windLevels(state: SoundFrame, cut: number) {
  const speed = state.run ? state.speed : 0;
  const airspeed = Math.min(1.15, (state.wind ?? speed) / 16);
  const fade = .5 - .5 * Math.cos(Math.PI * sat((speed * 3.6 - 25) / 25));
  // Among trees it blows less.
  const gate = fade * (1 - Math.min(.82, .58 * cut + .72 * state.skid)) * (1 - .45 * sat(state.forest));
  const rush = .12 * airspeed ** 2;
  return {
    breeze: .4 * .30 * airspeed ** 1.4 * gate,
    rush: state.run && state.airborne ? .65 * (rush + .095) : .4 * rush * gate,
  };
}

/** The hill's own air: what is left to hear standing at the top or riding a lift, and under the slowest skiing.
 * It gives way to the wind of going fast (`windLevels`). Trees keep some of it off and sigh with the rest. */
export function airLevels(state: SoundFrame) {
  const slow = 1 - .8 * sat((state.speed * 3.6 - 15) / 40);
  const blowing = Math.min(1.6, Math.max(.4, state.weatherWind)) ** 1.5;
  const trees = sat(state.forest);
  return { open: .085 * blowing * slow * (1 - .5 * trees), trees: .05 * blowing * slow * trees };
}

/** What comes back of the rider's own noise from the trunks around: each a little later, duller and from another side. */
const ECHOES = [[.024, -.7], [.041, .75], [.067, -.2]] as const;
/** As loud as this in thick forest, beside the noise itself. */
const ECHO_LEVEL = .3;

export function landing(impact: number, airTime: number, across = 0) {
  const force = sat(impact / 5);
  const flight = sat(airTime / .7);
  // Ignore the small sideways drift on a clean touchdown. At speed, soften
  // the initial crunch and let the snow moving across the edges carry the sound.
  const slide = sat((Math.abs(across) - 2) / 12);
  return {
    weight: .78 * force * (1 - .32 * slide),
    spray: .72 * force * (.45 + .55 * flight) * (1 - .55 * slide),
    rate: 1.22 - .22 * force - .1 * sat((impact - 5) / 5) - .1 * slide,
    slide,
    pan: .26 * Math.sign(across) * slide,
  };
}

function loop(bus: AudioNode, buffer: AudioBuffer, [start, end]: Clip) {
  const ctx = bus.context;
  const source = new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: start, loopEnd: end });
  const volume = new GainNode(ctx, { gain: 0 });
  const pan = new StereoPannerNode(ctx);
  source.connect(volume).connect(pan).connect(bus);
  source.start(0, start);
  return { gain: volume.gain, pan: pan.pan, rate: source.playbackRate };
}

export class PowderSound {
  readonly wind: GainNode;
  readonly glide;
  readonly edge;
  private readonly drift;
  private readonly breeze;
  private readonly rush;
  private readonly open;
  private readonly sigh;
  /** All that the rider makes of the snow; what the trees send back is taken from here. */
  private readonly own: GainNode;
  private readonly echo: GainNode;
  private poleSide = 1;

  constructor(private readonly bus: GainNode, private readonly buffer: AudioBuffer, wind: boolean) {
    this.wind = new GainNode(bus.context, { gain: wind ? 1 : 0 });
    this.wind.connect(bus);
    const ctx = bus.context;
    this.own = new GainNode(ctx);
    this.own.connect(bus);
    this.echo = new GainNode(ctx, { gain: 0 });
    this.echo.connect(bus);
    const dull = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 2200, Q: .5 });
    this.own.connect(dull);
    for (const [delayTime, pan] of ECHOES)
      dull.connect(new DelayNode(ctx, { delayTime, maxDelayTime: .1 })).connect(new StereoPannerNode(ctx, { pan })).connect(this.echo);
    this.glide = loop(this.own, buffer, clips.glide);
    this.edge = loop(this.own, buffer, clips.edge);
    this.drift = loop(this.own, buffer, clips.drift);
    this.breeze = loop(this.wind, buffer, clips.breeze);
    this.rush = loop(this.wind, buffer, clips.rush);
    // The same recordings again, slower, for the air of the hill: far off in the open, higher in the branches.
    const far = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 620, Q: .5 });
    const boughs = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 480, Q: .5 });
    far.connect(this.wind);
    boughs.connect(this.wind);
    this.open = loop(far, buffer, clips.breeze);
    this.sigh = loop(boughs, buffer, clips.rush);
    this.open.rate.value = .8;
    this.sigh.rate.value = .9;
  }

  update(s: SoundFrame, t: number): void {
    const v = Math.min(1.1, s.speed / 15);
    const move = s.run && s.contact ? sat(v * 9) ** .7 : 0;
    const hard = sat(.76 * Math.abs(s.edge) + .23 * Math.abs(s.lat));
    const cut = Math.min(1.12, hard * Math.max(0, s.load) ** .47);
    const side = Math.max(-.88, Math.min(.88, -.98 * s.edge));
    const { skid } = s;

    // A turn builds more slowly than the loss of contact at takeoff.
    this.glide.gain.setTargetAtTime(move * (.19 + .43 * v ** .72 + .39 * cut + .21 * skid), t, move ? .055 : .016);
    this.glide.rate.setTargetAtTime((.54 + .34 * v + .053 * hard) / .76, t, .11);
    this.glide.pan.setTargetAtTime(.19 * side, t, .055);
    this.edge.gain.setTargetAtTime(move * (.25 * hard + .24 * skid), t, move ? .085 : .018);
    this.edge.rate.setTargetAtTime(.9 + .16 * v, t, .11);
    this.edge.pan.setTargetAtTime(.33 * side, t, .055);
    this.drift.gain.setTargetAtTime(move * (.30 * cut + .21 * skid + .14 * v), t, .095);
    this.drift.pan.setTargetAtTime(.17 * side, t, .075);

    const wind = windLevels(s, cut);
    this.breeze.gain.setTargetAtTime(wind.breeze, t, .09);
    this.rush.gain.setTargetAtTime(wind.rush, t, .07);
    // Slow: a gust swells and goes.
    const air = airLevels(s);
    this.open.gain.setTargetAtTime(air.open, t, .5);
    this.sigh.gain.setTargetAtTime(air.trees, t, .5);
    this.echo.gain.setTargetAtTime(ECHO_LEVEL * sat(s.forest), t, .3);
  }

  private play([start, end]: Clip, t: number, gain: number, playbackRate: number, pan = 0): void {
    const ctx = this.bus.context;
    const source = new AudioBufferSourceNode(ctx, { buffer: this.buffer, playbackRate });
    source.connect(new GainNode(ctx, { gain })).connect(new StereoPannerNode(ctx, { pan })).connect(this.own);
    source.start(t, start, end - start);
  }

  land(impact: number, airTime: number, t: number, across = 0): void {
    const { weight, spray, rate, slide, pan } = landing(impact, airTime, across);
    this.play(clips.impact, t, weight, rate);
    this.play(clips.scatter, t + .012, spray, rate, slide ? pan : .05);
    if (!slide) return;

    // Feather a short section of the recorded edge into the continuing glide.
    const ctx = this.bus.context;
    const source = new AudioBufferSourceNode(ctx, { buffer: this.buffer, playbackRate: .82 });
    const volume = new GainNode(ctx, { gain: 0 });
    const end = t + .19 + .35 * slide;
    volume.gain.setValueAtTime(0, t);
    volume.gain.linearRampToValueAtTime(.42 * slide, t + .035);
    volume.gain.linearRampToValueAtTime(0, end);
    source.connect(volume).connect(new StereoPannerNode(ctx, { pan })).connect(this.own);
    source.start(t, clips.edge[0]);
    source.stop(end);
  }

  /** A tree lets its snow go: it slides off the boughs, then lands beneath them. */
  shed(pan: number, loud: number, t: number): void {
    this.play(clips.scatter, t, .5 * loud, .62, pan);
    this.play(clips.scatter, t + .22, .42 * loud, .5, pan * .8);
    this.play(clips.impact, t + .55, .3 * loud, .6, pan * .8);
  }

  pushOff(strength: number, t: number): void {
    this.play(clips.push, t, .10 + .09 * sat(strength), 1.1 - .1 * sat(strength));
  }

  pole(t: number): void {
    this.poleSide *= -1;
    this.play(clips.pole, t, .105, .95 + .14 * (t % 1), .26 * this.poleSide);
  }
}
