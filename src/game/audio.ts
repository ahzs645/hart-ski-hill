/**
 * Ride audio: the snow and the wind (`snowSound.ts`), the boost and the cues, made with Web Audio,
 * and music if the page gives some. It starts after a click or key, as browsers require.
 * All effects run through Cold Smoke's mixer (MIT, Copyright (c) 2026 Huisky, NOTICE.md).
 */

import type { Breath } from './breath';
import { prepareSnowSound, SnowSound } from './snowSound';
import type { SoundFrame } from './coldSmokeSound';
import type { Touchdown, TreeHit } from './riding';

export class RideAudio {
  private ctx: AudioContext | null = null;
  private snow: SnowSound | null = null;
  private boostGain: GainNode | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private musicIndex = 0;
  private muted = false;
  private wind = true;
  private paused = false;
  private away = false;
  private disposed = false;
  private breaths = 0;

  /** `music`: addresses of tracks, played in turn. */
  constructor(private readonly music: readonly string[] = []) {
    prepareSnowSound();
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get windEnabled(): boolean {
    return this.wind;
  }

  setWind(enabled: boolean): void {
    this.wind = enabled;
    this.snow?.setWind(enabled);
  }

  /** Start or resume the sound. Call from a user gesture. */
  resume(): void {
    if (this.disposed) return;
    // A ride opened by its address starts before any click or key; the first of those starts the sound.
    if (!this.ctx && navigator.userActivation?.hasBeenActive === false) return;
    this.ensureMusic();
    try {
      if (!this.ctx) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctor) {
          this.ctx = new Ctor({ latencyHint: 'interactive' });
          this.buildGraph(this.ctx);
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
    } catch {
      this.ctx = null;
    }
    if (this.musicEl && this.musicEl.paused && !this.quiet) {
      void this.musicEl.play().catch(() => undefined);
    }
  }

  toggleMuted(): boolean {
    this.muted = !this.muted;
    this.applyMute();
    return this.muted;
  }

  /** What the ride is doing this frame; nothing for a ride that stands still or is paused. */
  setMotion(state: Partial<SoundFrame> = {}): void {
    this.snow?.update(state);
  }

  setAway(away: boolean): void {
    this.away = away;
    this.applyMute();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.applyMute();
  }

  private get quiet(): boolean {
    return this.muted || this.paused || this.away;
  }

  private applyMute(): void {
    const quiet = this.quiet;
    this.snow?.mute(quiet);
    if (this.musicEl) {
      if (quiet) this.musicEl.pause();
      else void this.musicEl.play().catch(() => undefined);
    }
  }

  setBoost(on: boolean): void {
    if (!this.ctx || !this.boostGain) return;
    this.boostGain.gain.setTargetAtTime(on ? 0.15 : 0, this.ctx.currentTime, 0.08);
  }

  jump(strength: number): void {
    this.snow?.pushOff(strength);
  }

  land({ impact, airTime, across }: Touchdown): void {
    // Leave small bumps quiet, but keep the slide if the edges hit the snow sideways.
    if (airTime > 0.14 || impact > 1.6 || Math.abs(across) > 2) {
      this.snow?.land(impact * (airTime > 0.14 ? 1 : 0.5), airTime, across);
    }
  }

  crash(side = 0): void {
    this.snow?.knock(side);
  }

  trunk(hit: TreeHit): void {
    this.snow?.trunk(hit);
  }

  /** In among branches, on one side. */
  brush(side: number, hard: number, speed: number): void {
    this.snow?.brush(side, hard, speed);
  }

  /** A trunk going by close. */
  pass(side: number, close: number, speed: number): void {
    this.snow?.pass(side, close, speed);
  }

  breath({ kind, hard }: Breath, within: boolean): void {
    // From outside it is somebody else's, a few metres off. In is quieter than out.
    const loud = (kind === 'in' ? 0.55 : 1) * (0.12 + 0.62 * hard) * (within ? 1 : 0.28);
    this.breaths += 1;
    this.snow?.breath(kind, loud, (this.breaths * 0.618) % 1);
  }

  /** Snow off a tree a gust has shaken, `awayM` metres off. */
  shed(side: number, awayM: number): void {
    this.snow?.shed(side, 0.9 / (1 + (awayM / 11) ** 2));
  }

  muffle(deep: number): void {
    this.snow?.muffle(deep);
  }

  pole(): void {
    this.snow?.pole();
  }

  rail(): void {
    this.noiseBurst(0.3, 'bandpass', 1900, 2, 0.45);
  }

  push(): void {
    this.snow?.pushOff(0);
  }

  whoosh(): void {
    this.noiseBurst(0.42, 'bandpass', 650, 0.9, 0.5);
  }

  dispose(): void {
    this.disposed = true;
    if (this.musicEl) {
      try {
        this.musicEl.pause();
        this.musicEl.removeAttribute('src');
        this.musicEl.load();
      } catch {
        // ignore
      }
      this.musicEl = null;
    }
    try {
      if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => undefined);
    } catch {
      // ignore
    }
    this.ctx = null;
    this.snow = null;
    this.boostGain = null;
  }

  // ---- music ----

  private ensureMusic(): void {
    if (!this.music.length || this.musicEl || this.disposed) return;
    try {
      const el = new Audio();
      el.preload = 'auto';
      el.volume = 0.42;
      el.loop = false;
      el.addEventListener('ended', () => {
        this.musicIndex = (this.musicIndex + 1) % this.music.length;
        this.loadTrack();
        if (!this.quiet) void this.musicEl?.play().catch(() => undefined);
      });
      this.musicEl = el;
      this.loadTrack();
    } catch {
      this.musicEl = null;
    }
  }

  private loadTrack(): void {
    if (!this.musicEl) return;
    this.musicEl.src = this.music[this.musicIndex];
  }

  // ---- Web Audio effects ----

  private buildGraph(ctx: AudioContext): void {
    this.snow = new SnowSound(ctx, this.quiet, this.wind);
    // Keep the synthesized instrument on devices without an MP3 decoder.
    void this.snow.loadPowder().catch(() => undefined);
    void this.snow.loadBreath().catch(() => undefined);

    // Boost rumble.
    const boostSource = ctx.createBufferSource();
    boostSource.buffer = this.makeNoiseBuffer(ctx, 2);
    boostSource.loop = true;
    const boostFilter = ctx.createBiquadFilter();
    boostFilter.type = 'bandpass';
    boostFilter.frequency.value = 240;
    boostFilter.Q.value = 0.7;
    const boostGain = ctx.createGain();
    boostGain.gain.value = 0;
    boostSource.connect(boostFilter);
    boostFilter.connect(boostGain);
    boostGain.connect(this.snow.rig.bus);
    boostSource.start();
    this.boostGain = boostGain;
  }

  private makeNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    return buffer;
  }

  private noiseBurst(duration: number, type: BiquadFilterType, freq: number, q: number, gainValue: number): void {
    if (!this.ctx || !this.snow) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const source = ctx.createBufferSource();
      source.buffer = this.makeNoiseBuffer(ctx, duration + 0.05);
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.snow.rig.bus);
      source.start(t);
      source.stop(t + duration + 0.05);
    } catch {
      // ignore
    }
  }
}
