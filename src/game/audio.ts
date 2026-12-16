/**
 * Ride audio: wind, edge hiss, boost and the cues, made with Web Audio, and music if the
 * page gives some. It starts after a click or key, as browsers require.
 */

const clamp = (value: number, lo: number, hi: number): number => (value < lo ? lo : value > hi ? hi : value);

export class RideAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private hissGain: GainNode | null = null;
  private boostGain: GainNode | null = null;
  private musicEl: HTMLAudioElement | null = null;
  private musicIndex = 0;
  private muted = false;
  private disposed = false;

  /** `music`: addresses of tracks, played in turn. */
  constructor(private readonly music: readonly string[] = []) {}

  get isMuted(): boolean {
    return this.muted;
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
          this.ctx = new Ctor();
          this.buildGraph(this.ctx);
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
    } catch {
      this.ctx = null;
    }
    if (this.musicEl && this.musicEl.paused && !this.muted) {
      void this.musicEl.play().catch(() => undefined);
    }
  }

  toggleMuted(): boolean {
    this.muted = !this.muted;
    this.applyMute();
    if (this.musicEl) {
      this.musicEl.muted = this.muted;
      if (!this.muted) void this.musicEl.play().catch(() => undefined);
    }
    return this.muted;
  }

  /** `scrape` is how far across the snow the edges are, 0 to 1. */
  setMotion(speed: number, grounded: boolean, airborne: boolean, scrape = 0): void {
    if (!this.ctx || !this.windGain || !this.hissGain) return;
    const t = this.ctx.currentTime;
    const sp = clamp(speed / 22, 0, 1);
    const wind = 0.015 + sp * 0.18 + (airborne ? 0.075 : 0);
    const hiss = grounded ? sp * sp * 0.15 + scrape * Math.min(1, speed / 8) * 0.16 : 0.02;
    this.windGain.gain.setTargetAtTime(wind, t, 0.2);
    this.hissGain.gain.setTargetAtTime(hiss, t, 0.1);
  }

  setBoost(on: boolean): void {
    if (!this.ctx || !this.boostGain) return;
    this.boostGain.gain.setTargetAtTime(on ? 0.15 : 0, this.ctx.currentTime, 0.08);
  }

  jump(strength: number): void {
    this.tone(260 + strength * 120, 0.28, 'triangle', 0.09, 520 + strength * 220);
  }

  land(): void {
    this.noiseBurst(0.14, 'lowpass', 480, 0.7, 0.1);
  }

  crash(): void {
    this.noiseBurst(0.24, 'lowpass', 320, 0.6, 0.18);
    this.tone(140, 0.22, 'square', 0.05, 70);
  }

  rail(): void {
    this.tone(1240, 0.5, 'triangle', 0.03, 880);
    this.noiseBurst(0.3, 'bandpass', 2600, 3, 0.08);
  }

  push(): void {
    this.noiseBurst(0.18, 'bandpass', 1300, 0.8, 0.05);
  }

  trick(): void {
    this.tone(523.25, 0.16, 'sine', 0.07);
    this.tone(783.99, 0.22, 'sine', 0.06);
  }

  boost(): void {
    this.tone(180, 0.3, 'sawtooth', 0.04, 360);
  }

  wing(): void {
    this.noiseBurst(0.35, 'bandpass', 900, 0.9, 0.12);
  }

  drink(): void {
    this.tone(440, 0.12, 'sine', 0.06);
    this.tone(659.25, 0.16, 'sine', 0.06);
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
    this.master = null;
    this.windGain = null;
    this.hissGain = null;
    this.boostGain = null;
  }

  // ---- music ----

  private ensureMusic(): void {
    if (!this.music.length || this.musicEl || this.disposed) return;
    try {
      const el = new Audio();
      el.preload = 'auto';
      el.volume = 0.42;
      el.muted = this.muted;
      el.loop = false;
      el.addEventListener('ended', () => {
        this.musicIndex = (this.musicIndex + 1) % this.music.length;
        this.loadTrack();
        if (!this.muted) void this.musicEl?.play().catch(() => undefined);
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
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.55;
    master.connect(ctx.destination);
    this.master = master;

    // Continuous wind noise.
    const windSource = ctx.createBufferSource();
    windSource.buffer = this.makeNoiseBuffer(ctx, 3);
    windSource.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.55;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.015;
    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(master);
    windSource.start();
    this.windGain = windGain;

    // Ski edge / spray hiss.
    const hissSource = ctx.createBufferSource();
    hissSource.buffer = this.makeNoiseBuffer(ctx, 2);
    hissSource.loop = true;
    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'highpass';
    hissFilter.frequency.value = 1900;
    const hissGain = ctx.createGain();
    hissGain.gain.value = 0;
    hissSource.connect(hissFilter);
    hissFilter.connect(hissGain);
    hissGain.connect(master);
    hissSource.start();
    this.hissGain = hissGain;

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
    boostGain.connect(master);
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

  private applyMute(): void {
    if (!this.ctx || !this.master) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime, 0.04);
  }

  private tone(freq: number, duration: number, type: OscillatorType, gainValue: number, endFreq?: number): void {
    if (!this.ctx || !this.master) return;
    try {
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t + duration);
      }
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t);
      osc.stop(t + duration + 0.03);
    } catch {
      // ignore
    }
  }

  private noiseBurst(duration: number, type: BiquadFilterType, freq: number, q: number, gainValue: number): void {
    if (!this.ctx || !this.master) return;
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
      gain.connect(this.master);
      source.start(t);
      source.stop(t + duration + 0.05);
    } catch {
      // ignore
    }
  }
}
