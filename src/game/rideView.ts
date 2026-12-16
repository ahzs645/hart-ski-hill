/**
 * 3D ride: the hill and the land around it, with arcade riding, abilities, tricks,
 * lift rides, replay, tuner, clip recording and sound. The world itself is built in
 * `world/`, the figure in `rider.ts`.
 */

import * as THREE from 'three';
import type { Hill } from '../hill/loadHill';
import { difficultyStyle } from '../hill/format';
import type { SkiRoute } from '../hill/router';
import type { Vec2 } from '../hill/types';
import { DEFAULT_LAYER_STATE, LIFT_COLOR, MapRenderer, ROUTE_COLOR } from '../map/mapRenderer';
import { groomingOf } from '../hill/grooming';
import { RideAudio } from './audio';
import { RideControls } from './controls';
import { Rider, type Gear } from './rider';
import { MAX_SPEED, Riding, type FallCause, type RideEvent, type RideGround, type RideTuning } from './riding';
import { Forest, standingTrees } from './world/forest';
import { createGround } from './world/ground';
import { RideLight } from './world/light';
import { PostPipeline } from './world/post';
import { createRideGround } from './world/rideGround';
import { buildRunField } from './world/runField';
import { createSky } from './world/sky';
import { shapedHeight, snowShapes, type SnowShape } from './world/snowShapes';
import { SnowSpray } from './world/spray';
import { SnowTracks } from './world/tracks';
import { createHouses, createLifts, createRunFurniture, parkRails } from './world/village';

export interface RideStartOptions {
  /** Spawn point in local metres. Defaults to the top of the longest easy run. */
  start?: Vec2;
  heading?: number;
  runId?: string;
  route?: SkiRoute | null;
  label?: string;
}

export interface RideCallbacks {
  onOpenMap: () => void;
}

export interface RideViewOptions {
  /** Addresses of music tracks. Without any there is only the sound of the snow. */
  music?: readonly string[];
}

type CameraMode = 'chase' | 'first-person' | 'wide';
type AbilityKey = 'wing' | 'suit' | 'drink';
type SchoolStep = 'steer' | 'jump' | 'tuck';

interface AbilitySlot {
  active: number;
  cooldown: number;
  duration: number;
  cooldownTotal: number;
}

/** One moment of a ride: what is recorded, replayed, and put back afterwards. */
interface Moment {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  heading: number;
  turned: number;
  slide: number;
  plough: number;
  push: number;
  down: number;
  lean: number;
  tuck: number;
  grounded: boolean;
  backwards: boolean;
  grabbing: boolean;
  wing: boolean;
  suit: boolean;
}

interface PreReplayState {
  moment: Moment;
  boost: number;
  maxDrop: number;
  elapsed: number;
}

interface LiftRide {
  liftName: string;
  line: Vec2[];
  cumulative: number[];
  s: number;
  total: number;
  speed: number;
}

const MINIMAP_PX = 176;
/** Ground shown across the minimap. */
const MINIMAP_SPAN_M = 250;
/** Land drawn past the hill's own grid, so the map has no edge at the edge of the hill. */
const MINIMAP_MARGIN_M = 220;
/** The rider sits low in the circle: what is ahead matters more than what is behind. */
const MINIMAP_RIDER_Y = 0.62;
const ABILITY_KEYS: AbilityKey[] = ['wing', 'suit', 'drink'];
const ABILITY_CONFIG: Record<AbilityKey, { name: string; duration: number; cooldown: number }> = {
  wing: { name: 'Wing', duration: 5.5, cooldown: 10 },
  suit: { name: 'Suit', duration: 5, cooldown: 9 },
  drink: { name: 'Drink', duration: 4, cooldown: 8 },
};

function createAbilitySlots(): Record<AbilityKey, AbilitySlot> {
  return {
    wing: { active: 0, cooldown: 0, duration: ABILITY_CONFIG.wing.duration, cooldownTotal: ABILITY_CONFIG.wing.cooldown },
    suit: { active: 0, cooldown: 0, duration: ABILITY_CONFIG.suit.duration, cooldownTotal: ABILITY_CONFIG.suit.cooldown },
    drink: { active: 0, cooldown: 0, duration: ABILITY_CONFIG.drink.duration, cooldownTotal: ABILITY_CONFIG.drink.cooldown },
  };
}

const FALL_TEXT: Record<FallCause, string> = {
  tree: 'Into a tree',
  edge: 'Caught an edge',
  landing: 'Landed sideways',
  impact: 'Landed too hard',
};
const BUMP_TEXT: Record<FallCause, string> = { ...FALL_TEXT, tree: 'Tree! Ease off the trees' };
const SPIN_POINTS: Record<number, number> = { 180: 150, 360: 300, 540: 500, 720: 800 };
/** How close to the bottom of a lift its button shows, metres. */
const LIFT_NEAR_M = 25;

const SCHOOL_ORDER: SchoolStep[] = ['steer', 'jump', 'tuck'];
const SCHOOL_CONTENT: Record<SchoolStep, { title: string; keys: string; touch: string }> = {
  steer: { title: 'Steer', keys: 'A / D or ← / →', touch: 'drag your left thumb' },
  jump: { title: 'Jump', keys: 'hold Space, let go', touch: 'hold Jump, let go' },
  tuck: { title: 'Tuck', keys: 'hold W; S brakes', touch: 'push your thumb up; down brakes' },
};

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

function distancePointToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-9) return Math.hypot(px - ax, pz - az);
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function distanceToLine(p: Vec2, line: Vec2[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const d = distancePointToSegment(p.x, p.z, line[i - 1].x, line[i - 1].z, line[i].x, line[i].z);
    if (d < best) best = d;
  }
  return best;
}

function cumulativeLengths(points: Vec2[]): number[] {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  }
  return cum;
}

function pointAlongWithCum(line: Vec2[], cum: number[], s: number): Vec2 {
  if (line.length === 0) return { x: 0, z: 0 };
  if (line.length === 1) return line[0];
  const total = cum[cum.length - 1];
  const target = clamp(s, 0, total);
  for (let i = 1; i < line.length; i++) {
    if (cum[i] >= target) {
      const seg = cum[i] - cum[i - 1];
      if (seg <= 1e-9) return line[i];
      const t = (target - cum[i - 1]) / seg;
      return {
        x: line[i - 1].x + (line[i].x - line[i - 1].x) * t,
        z: line[i - 1].z + (line[i].z - line[i - 1].z) * t,
      };
    }
  }
  return line[line.length - 1];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Timer with tenths, as used by the ride HUD (m:ss.t). */
function formatTimer(seconds: number): string {
  const total = Math.max(0, seconds);
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  const tenths = Math.floor((total * 10) % 10);
  return `${minutes}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export class RideView {
  private readonly container: HTMLElement;
  private readonly hill: Hill;
  private readonly callbacks: RideCallbacks;
  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rider = new Rider();
  private readonly light: RideLight;
  private readonly sky: THREE.Mesh;
  private readonly post: PostPipeline;
  private readonly spray = new SnowSpray();
  private readonly tracks: SnowTracks;
  private forest: Forest | null = null;
  private readonly snowNormal = new THREE.Vector3(0, 1, 0);
  private readonly chest = new THREE.Vector3();
  private lastTrack: { x: number; z: number; heading: number } | null = null;
  private readonly lowPower = window.matchMedia('(pointer: coarse)').matches;
  private pixelRatio = 1;
  private slowFrames = 0;
  private frameCount = 0;
  private minimapStill: HTMLCanvasElement | null = null;
  private readonly ground: RideGround;
  private readonly shapes: SnowShape[];
  private readonly ride: Riding;
  private controls!: RideControls;
  private touch = false;
  private readonly resizeObserver: ResizeObserver;
  private readonly mapRenderer: MapRenderer;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly hudGear: HTMLElement;
  private readonly hudScoreCard: HTMLElement;
  private readonly hudSpeed: HTMLElement;
  private readonly hudTimer: HTMLElement;
  private readonly hudAltitude: HTMLElement;
  private readonly hudDrop: HTMLElement;
  private readonly hudScore: HTMLElement;
  private readonly hudRun: HTMLElement;
  private readonly runDot: HTMLElement;
  private readonly hudBoost: HTMLElement;
  private readonly hudBoostFill: SVGElement;
  private readonly hudCamera: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly schoolEl: HTMLElement;
  private readonly schoolTitle: HTMLElement;
  private readonly schoolDetail: HTMLElement;
  private readonly pauseEl: HTMLElement;
  private readonly pauseButton: HTMLButtonElement;
  private readonly tunerPanel: HTMLElement;
  private readonly tunerInputs: NodeListOf<HTMLInputElement>;
  private readonly replayBanner: HTMLElement;
  private readonly recIndicator: HTMLElement;
  private readonly soundLabel: HTMLElement;
  private readonly fallsLabel: HTMLElement;
  private readonly brakeHelp: NodeListOf<HTMLElement>;
  private readonly liftButton: HTMLButtonElement;
  private readonly grabButton: HTMLElement;
  private readonly boostButton: HTMLElement;
  private readonly abilityEls: Record<AbilityKey, { button: HTMLButtonElement; state: HTMLElement; fill: HTMLElement }>;
  private readonly audio: RideAudio;
  private routeLine: THREE.Line | null = null;
  private active = false;
  private running = false;
  private rafId = 0;
  private lastTime = 0;
  private route: SkiRoute | null = null;

  private boost = 1;
  private boosting = false;
  /** Lean into the turn, -1 left to 1 right. */
  private lean = 0;
  private tuckAmount = 0;
  private jumpCharging = false;
  private jumpWindup = 0;
  private lying = false;
  private onLift: LiftRide | null = null;
  private score = 0;
  private elapsed = 0;
  private started = false;
  private maxDrop = 0;
  private currentRun = '';
  private nearestRunName = '';
  /** 1 on groomed snow, 0 in powder. */
  private groomed = 1;
  private runCheckTimer = 0;
  private cameraMode: CameraMode = 'chase';
  private cameraTarget = new THREE.Vector3();
  private sprayTimer = 0;
  private hudTimerAccum = 0;
  private minimapTimer = 0;
  private toastTimeout = 0;
  private readonly abilities: Record<AbilityKey, AbilitySlot> = createAbilitySlots();
  private readonly tuning: RideTuning = { gravityScale: 1, dragScale: 1, turnScale: 1, boostStrength: 1, falls: true };
  private readonly replayFrames: Moment[] = [];
  private replayMoment: Moment | null = null;
  private replayMode = false;
  private replayCursor = 0;
  private replayAccum = 0;
  private replayRecordTimer = 0;
  private preReplay: PreReplayState | null = null;
  private clipRecording = false;
  private mediaRecorder: MediaRecorder | null = null;
  private clipChunks: Blob[] = [];
  private clipTimeout = 0;
  private schoolDone = false;
  private schoolHideTimer = 0;
  private paused = false;
  private readonly schoolSteps: Record<SchoolStep, boolean> = { steer: false, jump: false, tuck: false };
  private spawn: { x: number; z: number; heading: number; label: string } = {
    x: 0,
    z: 0,
    heading: 0,
    label: '',
  };

  constructor(container: HTMLElement, hill: Hill, callbacks: RideCallbacks, options: RideViewOptions = {}) {
    this.audio = new RideAudio(options.music);
    this.container = container;
    this.hill = hill;
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'ride-root';
    this.root.innerHTML = `
      <canvas class="ride-canvas" aria-label="${escapeHtml(hill.meta.name)} 3D ski hill"></canvas>
      <div class="ride-hud ride-hud-run">
        <button type="button" class="hud-pause-btn" data-action="pause" aria-label="Pause game" title="Pause (Esc)">
          <span class="pause-bars" aria-hidden="true"><i></i><i></i></span>
        </button>
        <span class="run-dot" aria-hidden="true"></span>
        <strong class="hud-run-value">—</strong>
        <button type="button" class="hud-respawn-btn" data-action="respawn" aria-label="Respawn" title="Respawn (R)">
          <span aria-hidden="true">↻</span>
        </button>
        <button type="button" class="hud-map-btn" data-action="map" aria-label="Back to the trail map" title="Trail map (M)">
          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5 7.5 3l5 2 5-2v12l-5 2-5-2-5 2ZM7.5 3v12M12.5 5v12"/></svg>
        </button>
      </div>
      <div class="ride-hud ride-hud-timer">
        <strong class="hud-timer-value">0:00.0</strong>
      </div>
      <div class="ride-hud ride-hud-minimap">
        <div class="ride-minimap-card">
          <canvas class="ride-minimap" width="176" height="176" aria-label="Hill minimap"></canvas>
        </div>
      </div>
      <div class="ride-school" hidden>
        <span class="school-progress-bar" aria-hidden="true"><i></i><i></i><i></i></span>
        <span><strong class="school-title"></strong> <span class="school-detail"></span></span>
        <button type="button" class="school-close" data-ride-action="skip-school" aria-label="Hide these tips">✕</button>
      </div>
      <div class="ride-tuner" hidden>
        <div class="tuner-head">
          <strong>Tuner</strong>
          <button type="button" class="tuner-close" data-tuner-close aria-label="Close tuner">✕</button>
        </div>
        <label class="tuner-row">
          <span>Gravity</span>
          <input type="range" data-tune="gravityScale" min="0.3" max="1.8" step="0.05" value="1" />
          <output data-tune-value="gravityScale">1.00</output>
        </label>
        <label class="tuner-row">
          <span>Drag</span>
          <input type="range" data-tune="dragScale" min="0.4" max="1.8" step="0.05" value="1" />
          <output data-tune-value="dragScale">1.00</output>
        </label>
        <label class="tuner-row">
          <span>Turning</span>
          <input type="range" data-tune="turnScale" min="0.4" max="1.8" step="0.05" value="1" />
          <output data-tune-value="turnScale">1.00</output>
        </label>
        <label class="tuner-row">
          <span>Boost</span>
          <input type="range" data-tune="boostStrength" min="0.4" max="2" step="0.05" value="1" />
          <output data-tune-value="boostStrength">1.00</output>
        </label>
        <p class="tuner-note">Arcade physics tweaks, applied live.</p>
      </div>
      <div class="ride-hud ride-hud-bottom-left">
        <div class="hud-speed-wrap">
          <div class="hud-boost-ring" role="progressbar" aria-label="Boost" aria-valuenow="100">
            <svg viewBox="0 0 44 44" aria-hidden="true">
              <circle class="boost-ring-track" cx="22" cy="22" r="18"></circle>
              <circle class="boost-ring-fill" cx="22" cy="22" r="18"></circle>
            </svg>
            <span class="boost-key">E</span>
          </div>
          <div class="hud-speed-card">
            <span class="hud-speed-value">0</span><span class="hud-unit">km/h</span>
          </div>
        </div>
        <button type="button" class="ability-btn ability-btn-wing" data-ability="wing" aria-label="Wing ability (G)" title="Wing (G): glide through the air">
          <span class="ability-key">G</span>
          <svg viewBox="0 0 32 24" width="30" height="23" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 11C8 3 24 3 29 11c-8-3-18-3-26 0Z" fill="currentColor" fill-opacity=".2"/><path d="M5 11l11 11 11-11M12 9l4 13 4-13" stroke-width="1.3"/></svg>
          <span class="ability-name">Wing</span><span class="ability-state">Ready</span>
          <span class="ability-meter"><i></i></span>
        </button>
        <button type="button" class="ability-btn is-idle" data-ability="suit" aria-label="Wingsuit ability (F)" title="Suit (F)">
          <span class="ability-key">F</span><span class="ability-name">Suit</span><span class="ability-state">Ready</span>
          <span class="ability-meter"><i></i></span>
        </button>
        <button type="button" class="ability-btn is-idle" data-ability="drink" aria-label="Energy drink ability (Q)" title="Drink (Q)">
          <span class="ability-key">Q</span><span class="ability-name">Drink</span><span class="ability-state">Ready</span>
          <span class="ability-meter"><i></i></span>
        </button>
        <div class="hud-score-card" hidden><span class="hud-score-value">0</span><span class="hud-unit">points</span></div>
      </div>
      <button type="button" class="hud-lift-btn" data-action="lift" hidden></button>
      <div class="ride-touch">
        <div class="touch-zone" aria-label="Steer: drag left or right. Up tucks, down brakes."><div class="touch-stick" aria-hidden="true"><i></i></div></div>
        <div class="touch-buttons">
          <button type="button" data-touch="grab">Switch</button>
          <button type="button" data-touch="boost">Boost</button>
          <button type="button" data-touch="jump">Jump</button>
        </div>
      </div>
      <div class="ride-hud ride-hud-attribution">
        <span>© OpenStreetMap contributors</span>
        <span class="attribution-sep">·</span>
        <span>LiDARBC · NRCan</span>
        <button type="button" class="hud-info-btn" data-action="pause" aria-label="Controls and options" title="Controls &amp; options (Esc)">i</button>
      </div>
      <div class="ride-pause" hidden>
        <div class="ride-pause-card">
          <div class="ride-pause-head">
            <strong>Paused</strong>
            <button type="button" class="school-skip" data-action="pause">Resume</button>
          </div>
          <p class="ride-pause-sub">Altitude <span class="hud-alt-value">—</span> · drop <span class="hud-drop-value">0 m</span></p>
          <div class="pause-controls">
            <span><kbd>W</kbd>/<kbd>↑</kbd> tuck, and push along the flat</span>
            <span><kbd>S</kbd>/<kbd>↓</kbd> <span class="help-brake"></span></span>
            <span><kbd>A</kbd>/<kbd>D</kbd> or <kbd>←</kbd>/<kbd>→</kbd> steer; in the air, spin</span>
            <span><kbd>Space</kbd> hold, let go to jump</span>
            <span><kbd>Shift</kbd>/<kbd>J</kbd>/<kbd>K</kbd> grab in the air; on the snow, turn backwards (switch)</span>
            <span><kbd>E</kbd>/<kbd>B</kbd> boost · <kbd>G</kbd> wing · <kbd>F</kbd> suit · <kbd>Q</kbd> drink</span>
            <span><kbd>V</kbd> look back · <kbd>L</kbd> lift · <kbd>X</kbd> lie down</span>
            <span><kbd>C</kbd> camera · <kbd>R</kbd> respawn · <kbd>H</kbd> HUD</span>
            <span><kbd>T</kbd> tuner · <kbd>P</kbd> replay · <kbd>Y</kbd> clip · <kbd>U</kbd> sound</span>
            <span><kbd>Z</kbd> snowboard or skis · <kbd>M</kbd> trail map</span>
          </div>
          <div class="pause-controls pause-controls-touch">
            <span><b>Left thumb</b> drag to steer; in the air, spin</span>
            <span><b>Push up</b> tuck, and push along the flat</span>
            <span><b>Pull down</b> <span class="help-brake"></span></span>
            <span><b>Jump</b> hold, let go to pop</span>
            <span><b>Switch</b> ride backwards; in the air it is <b>Grab</b></span>
          </div>
          <div class="pause-actions">
            <button type="button" class="ride-btn" data-action="respawn">Respawn</button>
            <button type="button" class="ride-btn" data-action="camera">Camera · <span class="hud-camera-value">Chase camera</span></button>
            <button type="button" class="ride-btn" data-action="gear">Ride on · <span class="hud-gear-value">Snowboard</span></button>
            <button type="button" class="ride-btn" data-action="sound"><span class="sound-label">Sound</span></button>
            <button type="button" class="ride-btn" data-action="falls">Falls · <span class="falls-label">On</span></button>
            <button type="button" class="ride-btn" data-action="replay">Replay</button>
            <button type="button" class="ride-btn" data-tuner-open>Tuner</button>
            <button type="button" class="ride-btn is-main" data-action="map">Trail map</button>
          </div>
        </div>
      </div>
      <div class="ride-replay-banner" hidden>Replay — press P to exit</div>
      <div class="ride-rec-indicator" hidden><span></span>REC</div>
      <div class="ride-hud-hidden-hint" hidden>Press <kbd>H</kbd> to show the HUD</div>
      <div class="ride-toast" role="status" aria-live="polite"></div>
    `;
    container.appendChild(this.root);

    const q = <T extends Element>(selector: string): T => {
      const el = this.root.querySelector<T>(selector);
      if (!el) throw new Error(`Ride view is missing ${selector}`);
      return el;
    };

    this.canvas = q<HTMLCanvasElement>('.ride-canvas');
    this.hudSpeed = q<HTMLElement>('.hud-speed-value');
    this.hudTimer = q<HTMLElement>('.hud-timer-value');
    this.hudAltitude = q<HTMLElement>('.hud-alt-value');
    this.hudDrop = q<HTMLElement>('.hud-drop-value');
    this.hudScore = q<HTMLElement>('.hud-score-value');
    this.hudScoreCard = q<HTMLElement>('.hud-score-card');
    this.hudGear = q<HTMLElement>('.hud-gear-value');
    this.runDot = q<HTMLElement>('.run-dot');
    this.hudRun = q<HTMLElement>('.hud-run-value');
    this.hudBoostFill = q<SVGElement>('.boost-ring-fill');
    this.hudBoost = q<HTMLElement>('.hud-boost-ring');
    this.hudCamera = q<HTMLElement>('.hud-camera-value');
    this.toast = q<HTMLElement>('.ride-toast');
    this.minimapCanvas = q<HTMLCanvasElement>('.ride-minimap');
    this.schoolEl = q<HTMLElement>('.ride-school');
    this.schoolTitle = q<HTMLElement>('.school-title');
    this.schoolDetail = q<HTMLElement>('.school-detail');
    this.pauseEl = q<HTMLElement>('.ride-pause');
    this.pauseButton = q<HTMLButtonElement>('.hud-pause-btn');
    this.tunerPanel = q<HTMLElement>('.ride-tuner');
    this.tunerInputs = this.root.querySelectorAll<HTMLInputElement>('input[data-tune]');
    this.replayBanner = q<HTMLElement>('.ride-replay-banner');
    this.recIndicator = q<HTMLElement>('.ride-rec-indicator');
    this.soundLabel = q<HTMLElement>('.sound-label');
    this.fallsLabel = q<HTMLElement>('.falls-label');
    this.brakeHelp = this.root.querySelectorAll<HTMLElement>('.help-brake');
    this.liftButton = q<HTMLButtonElement>('.hud-lift-btn');
    this.grabButton = q<HTMLElement>('[data-touch="grab"]');
    this.boostButton = q<HTMLElement>('[data-touch="boost"]');
    const abilityEls = {} as Record<AbilityKey, { button: HTMLButtonElement; state: HTMLElement; fill: HTMLElement }>;
    for (const key of ABILITY_KEYS) {
      const button = q<HTMLButtonElement>(`.ability-btn[data-ability="${key}"]`);
      abilityEls[key] = {
        button,
        state: q<HTMLElement>(`.ability-btn[data-ability="${key}"] .ability-state`),
        fill: q<HTMLElement>(`.ability-btn[data-ability="${key}"] .ability-meter i`),
      };
    }
    this.abilityEls = abilityEls;

    const minimapCtx = this.minimapCanvas.getContext('2d');
    if (!minimapCtx) throw new Error('Minimap canvas is not available');
    this.minimapCtx = minimapCtx;
    this.mapRenderer = new MapRenderer(hill);
    this.mapRenderer.onImageLoad(() => {
      this.minimapStill = null;
    });

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.3, 16000);
    this.post = new PostPipeline(this.renderer, { contactShading: !this.lowPower, samples: this.lowPower ? 2 : 4 });
    this.light = new RideLight(this.scene, this.lowPower ? 2048 : 4096);
    this.sky = createSky(14000);
    this.tracks = this.lowPower ? new SnowTracks(512, 0.08) : new SnowTracks(1024, 0.045);

    const trees = standingTrees(hill);
    const field = buildRunField(
      hill.runs.map((run) => ({ line: run.local, ...groomingOf(run) })),
      hill.terrain.localWidth,
      hill.terrain.localHeight,
    );
    this.shapes = snowShapes(hill.runs);
    this.ground = createRideGround(hill, { field, shapes: this.shapes, trees, rails: parkRails(hill) });
    this.ride = new Riding(this.ground, this.tuning);
    const footprints =
      hill.neighbourhood?.buildings ?? hill.buildings.map((b) => b.local.map((p): [number, number] => [p.x, p.z]));
    this.scene.add(
      this.sky,
      createGround(hill, { field, shapes: this.shapes, trees, tracks: this.tracks, paintSize: this.lowPower ? 1024 : 2048 }),
      createHouses(footprints, hill.land),
      createLifts(hill),
      createRunFurniture(hill),
      this.rider.group,
      this.spray.points,
    );
    this.plantForest(trees);

    let gear: Gear = 'board';
    try {
      if (localStorage.getItem('hart-ski-gear') === 'skis') gear = 'skis';
    } catch {
      // Private browsing: start on the board.
    }
    this.setGear(gear);
    try {
      if (localStorage.getItem('hart-ski-falls') === 'off') this.setFalls(false);
    } catch {
      // Private browsing: falls stay on.
    }

    try {
      this.schoolDone = sessionStorage.getItem('hart-ski-school-done') === '1';
    } catch {
      this.schoolDone = false;
    }

    this.pixelRatio = Math.min(window.devicePixelRatio || 1, this.lowPower ? 1.5 : 2);
    this.bindUi();
    this.controls = new RideControls(this.root, {
      onJumpDown: () => this.jumpDown(),
      onJumpUp: () => {
        if (this.jumpCharging) this.releaseJump();
      },
      onTouchChange: (touch) => {
        this.touch = touch;
        this.updateSchoolUi();
        this.updateLiftButton();
      },
    });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();
    this.root.addEventListener('click', this.onRootClick);
    this.root.addEventListener('pointerdown', this.onRootPointerDown, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
  }

  private plantForest(trees: ReturnType<typeof standingTrees>): void {
    this.forest = new Forest(trees, this.hill.land, {
      nearM: this.lowPower ? 70 : 130,
      farM: this.lowPower ? 900 : 2600,
    });
    this.scene.add(this.forest.group);
  }

  private setGear(gear: Gear): void {
    this.rider.setGear(gear);
    this.ride.gear = gear;
    this.hudGear.textContent = gear === 'board' ? 'Snowboard' : 'Skis';
    this.brakeHelp.forEach((el) => {
      el.textContent = gear === 'board' ? 'slide sideways to a stop' : 'snowplough; with a turn, stop sideways';
    });
  }

  private setFalls(on: boolean): void {
    this.tuning.falls = on;
    this.fallsLabel.textContent = on ? 'On' : 'Off';
  }

  private toggleGear(): void {
    const gear: Gear = this.rider.currentGear === 'board' ? 'skis' : 'board';
    this.setGear(gear);
    this.updateSkierTransform(0);
    this.showToast(gear === 'board' ? 'Snowboard' : 'Skis');
    try {
      localStorage.setItem('hart-ski-gear', gear);
    } catch {
      // The choice lasts for this visit only.
    }
  }

  private updateRouteLine(): void {
    if (this.routeLine) {
      this.scene.remove(this.routeLine);
      this.routeLine.geometry.dispose();
      this.routeLine = null;
    }
    const route = this.route;
    if (!route || route.geometry.length < 2) return;
    const { terrain } = this.hill;
    const points: THREE.Vector3[] = [];
    for (let i = 1; i < route.geometry.length; i++) {
      const a = route.geometry[i - 1];
      const b = route.geometry[i];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const parts = Math.max(1, Math.ceil(len / 4));
      for (let k = i === 1 ? 0 : 1; k <= parts; k++) {
        const t = k / parts;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        points.push(new THREE.Vector3(x, terrain.elevationAt(x, z) + 0.55, z));
      }
    }
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    this.routeLine = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: ROUTE_COLOR }));
    this.routeLine.name = 'route';
    this.scene.add(this.routeLine);
  }

  // ---- public API ----

  setRoute(route: SkiRoute | null): void {
    this.route = route;
    this.minimapStill = null;
    this.updateRouteLine();
  }

  setActive(active: boolean): void {
    this.active = active;
    if (active) {
      this.resize();
      this.lastTime = performance.now();
      if (!this.running) {
        this.running = true;
        this.rafId = requestAnimationFrame(this.tick);
      }
    } else {
      this.controls.clear();
      this.jumpCharging = false;
      this.jumpWindup = 0;
      this.boosting = false;
      this.audio.setBoost(false);
      this.running = false;
      cancelAnimationFrame(this.rafId);
    }
  }

  start(options: RideStartOptions = {}): void {
    this.audio.resume();
    this.setPaused(false, true);
    if (this.clipRecording) this.stopClip();
    if (this.replayMode) this.exitReplay(true);
    this.tunerPanel.hidden = true;
    this.setRoute(options.route ?? null);
    let spawn = options.start;
    let heading = options.heading;
    let label = options.label ?? '';

    if (spawn && heading === undefined) {
      const s = this.hill.terrain.sample(spawn.x, spawn.z);
      // Fall line: point downhill (opposite the gradient).
      heading = Math.atan2(-s.slopeX, -s.slopeZ);
    }

    if (!spawn) {
      let chosenRun = options.runId ? this.hill.runs.find((r) => r.id === options.runId) : undefined;
      if (!chosenRun) {
        chosenRun = this.hill.runs.find((r) => (r.name ?? '').toLowerCase() === 'terrain park');
      }
      if (!chosenRun) {
        const easy = this.hill.runs.filter((r) => r.difficulty === 'easy');
        const pool = easy.length > 0 ? easy : this.hill.runs;
        chosenRun = pool.reduce((best, r) => (r.lengthM > best.lengthM ? r : best), pool[0]);
      }
      if (chosenRun) {
        const a = chosenRun.local[0];
        const b = chosenRun.local[1] ?? chosenRun.local[chosenRun.local.length - 1];
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
        spawn = { x: a.x + dx * 1.5, z: a.z + dz * 1.5 };
        heading = Math.atan2(dx, dz);
        label = chosenRun.displayName;
      }
    }

    if (!spawn) spawn = { x: this.hill.terrain.localWidth / 2, z: this.hill.terrain.localHeight / 2 };
    if (heading === undefined) heading = 0;

    this.spawn = { x: spawn.x, z: spawn.z, heading, label };
    this.resetToSpawn(true);
    this.showSchoolIfNeeded();
  }

  respawn(): void {
    if (this.replayMode) this.exitReplay(true);
    if (this.onLift) this.onLift = null;
    if (this.lying) this.lying = false;
    this.resetToSpawn(false);
    this.showToast(`Respawn: ${this.spawn.label || 'hill'}`);
  }

  private resetToSpawn(resetTimer: boolean): void {
    this.ride.place(this.spawn.x, this.spawn.z, this.spawn.heading);
    this.boost = 1;
    this.boosting = false;
    this.jumpCharging = false;
    this.jumpWindup = 0;
    this.lean = 0;
    this.tuckAmount = 0;
    this.lying = false;
    this.onLift = null;
    for (const key of ABILITY_KEYS) {
      this.abilities[key].active = 0;
      this.abilities[key].cooldown = 0;
    }
    this.lastTrack = null;
    this.spray.clear();
    if (resetTimer) this.tracks.clear();
    if (resetTimer) {
      this.elapsed = 0;
      this.started = false;
      this.maxDrop = 0;
      this.score = 0;
      this.replayFrames.length = 0;
      this.replayCursor = 0;
      this.replayAccum = 0;
      this.replayRecordTimer = 0;
      this.jumpCharging = false;
      this.jumpWindup = 0;
      this.schoolSteps.steer = false;
      this.schoolSteps.jump = false;
      this.schoolSteps.tuck = false;
      this.updateSchoolUi();
    }
    this.currentRun = this.spawn.label || '';
    this.nearestRunName = '';
    this.runCheckTimer = 0;
    this.updateRunInfo(0);
    // Snap the camera behind the skier right away.
    this.snapCamera();
    this.updateSkierTransform(0);
    this.hudTimerAccum = 1;
    this.updateHud(0);
    this.drawMinimap();
  }

  destroy(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.stopClip(false);
    window.clearTimeout(this.toastTimeout);
    window.clearTimeout(this.schoolHideTimer);
    this.audio.dispose();
    this.root.remove();
    this.scene.traverse((part) => {
      if (!(part instanceof THREE.Mesh || part instanceof THREE.Line || part instanceof THREE.Points)) return;
      part.geometry.dispose();
      for (const material of [part.material].flat()) material.dispose();
    });
    this.tracks.texture.dispose();
    this.post.dispose();
    this.renderer.dispose();
    // A page that opens and closes the ride would run out of contexts waiting for the browser to free this one.
    this.renderer.forceContextLoss();
  }

  // ---- UI/input ----

  private bindUi(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.audio.resume();
        const action = button.dataset.action;
        if (action === 'respawn') {
          if (this.paused) this.setPaused(false, true);
          this.respawn();
        } else if (action === 'camera') this.cycleCamera();
        else if (action === 'map') this.callbacks.onOpenMap();
        else if (action === 'gear') this.toggleGear();
        else if (action === 'lift') this.toggleLift();
        else if (action === 'replay') {
          this.setPaused(false, true);
          this.toggleReplay();
        } else if (action === 'falls') {
          this.setFalls(!this.tuning.falls);
          try {
            localStorage.setItem('hart-ski-falls', this.tuning.falls ? 'on' : 'off');
          } catch {
            // The choice lasts for this visit only.
          }
        }
        else if (action === 'sound') this.toggleMute();
        else if (action === 'pause') this.setPaused(!this.paused);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-ability]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.audio.resume();
        const key = button.dataset.ability;
        if (key === 'wing' || key === 'suit' || key === 'drink') this.activateAbility(key);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-ride-action]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        const action = button.dataset.rideAction;
        if (action === 'skip-school' || action === 'close-school') this.markSchoolDone();
      });
    });

    this.root.querySelector<HTMLButtonElement>('[data-tuner-close]')?.addEventListener('click', () => {
      this.tunerPanel.hidden = true;
    });

    this.root.querySelector<HTMLButtonElement>('[data-tuner-open]')?.addEventListener('click', (event) => {
      event.stopPropagation();
      this.tunerPanel.hidden = false;
      this.setPaused(false, true);
    });

    this.tunerInputs.forEach((input) => {
      input.addEventListener('input', () => {
        const key = input.dataset.tune;
        if (key !== 'gravityScale' && key !== 'dragScale' && key !== 'turnScale' && key !== 'boostStrength') {
          return;
        }
        const value = Number(input.value);
        if (!Number.isFinite(value)) return;
        this.tuning[key] = value;
        const output = this.root.querySelector<HTMLElement>(`[data-tune-value="${key}"]`);
        if (output) output.textContent = value.toFixed(2);
      });
    });

    this.hudBoost.setAttribute('role', 'progressbar');
    this.hudBoost.setAttribute('aria-label', 'Boost');
    this.updateSchoolUi();
  }

  /** Pause freezes the simulation while leaving the scene rendered. */
  private setPaused(paused: boolean, silent = false): void {
    if (this.paused === paused) {
      if (!paused) this.pauseEl.hidden = true;
      return;
    }
    this.paused = paused;
    this.pauseEl.hidden = !paused;
    this.pauseButton.setAttribute('aria-label', paused ? 'Resume game' : 'Pause game');
    this.pauseButton.title = paused ? 'Resume (Esc)' : 'Pause (Esc)';
    this.pauseButton.classList.toggle('is-paused', paused);
    if (paused) {
      this.controls.clear();
      this.jumpCharging = false;
      this.jumpWindup = 0;
      this.boosting = false;
      this.audio.setBoost(false);
      if (!silent) this.showToast('Paused');
    } else if (!silent) {
      this.showToast('Resumed');
    }
  }

  private readonly onRootPointerDown = (): void => {
    this.audio.resume();
  };

  private readonly onRootClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target && target.closest('button, input, select, label, a')) return;
    this.canvas.focus?.();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    // The browser's own shortcuts, and those of the page around the ride.
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(event.code)) {
      event.preventDefault();
    }
    this.audio.resume();
    if (this.paused && event.code !== 'Escape') {
      if (event.code === 'KeyH') this.toggleHud();
      else if (event.code === 'KeyT') this.toggleTuner();
      else if (event.code === 'KeyU') this.toggleMute();
      return;
    }
    if (event.repeat) {
      this.controls.keyDown(event.code);
      return;
    }
    switch (event.code) {
      case 'KeyR':
        this.respawn();
        break;
      case 'KeyC':
        this.cycleCamera();
        break;
      case 'KeyM':
      case 'KeyN':
        this.callbacks.onOpenMap();
        break;
      case 'KeyH':
        this.toggleHud();
        break;
      case 'KeyT':
        this.toggleTuner();
        break;
      case 'KeyP':
        this.toggleReplay();
        break;
      case 'KeyY':
        this.toggleClip();
        break;
      case 'KeyU':
        this.toggleMute();
        break;
      case 'KeyG':
        this.activateAbility('wing');
        break;
      case 'KeyF':
        this.activateAbility('suit');
        break;
      case 'KeyQ':
        this.activateAbility('drink');
        break;
      case 'KeyL':
        this.toggleLift();
        break;
      case 'KeyX':
        this.toggleLieDown();
        break;
      case 'KeyZ':
        this.toggleGear();
        break;
      case 'Space':
        this.jumpDown();
        break;
      case 'Escape':
        if (!this.tunerPanel.hidden) this.tunerPanel.hidden = true;
        else if (this.replayMode) this.exitReplay(true);
        else this.setPaused(!this.paused);
        break;
      default:
        break;
    }
    this.controls.keyDown(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.controls.keyUp(event.code);
    if (event.code === 'Space' && this.jumpCharging) {
      this.releaseJump();
    }
  };

  private readonly onWindowBlur = (): void => {
    this.controls.clear();
    this.jumpCharging = false;
    this.jumpWindup = 0;
  };

  cycleCamera(): void {
    const order: CameraMode[] = ['chase', 'wide', 'first-person'];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.cameraMode = next;
    this.hudCamera.textContent =
      next === 'chase' ? 'Chase camera' : next === 'wide' ? 'Wide camera' : 'First person';
    this.showToast(this.hudCamera.textContent);
    this.rider.group.visible = next !== 'first-person';
  }

  private toggleHud(): void {
    const hidden = this.root.classList.toggle('is-hud-hidden');
    const hint = this.root.querySelector<HTMLElement>('.ride-hud-hidden-hint');
    if (hint) hint.hidden = !hidden;
    this.showToast(hidden ? 'HUD hidden — H to show' : 'HUD shown');
  }

  private toggleTuner(): void {
    this.tunerPanel.hidden = !this.tunerPanel.hidden;
    this.showToast(this.tunerPanel.hidden ? 'Tuner closed' : 'Tuner — adjust physics live');
  }

  private toggleMute(): void {
    this.audio.resume();
    const muted = this.audio.toggleMuted();
    this.soundLabel.textContent = muted ? 'Muted' : 'Sound';
    this.showToast(muted ? 'Sound off' : 'Sound on');
  }

  private showToast(message: string): void {
    this.toast.textContent = message;
    this.toast.classList.add('is-visible');
    window.clearTimeout(this.toastTimeout);
    this.toastTimeout = window.setTimeout(() => this.toast.classList.remove('is-visible'), 1500);
  }

  // ---- Ride School ----

  private showSchoolIfNeeded(): void {
    if (this.schoolDone) {
      this.schoolEl.hidden = true;
      return;
    }
    this.schoolEl.hidden = false;
    this.updateSchoolUi();
  }

  private markSchoolStep(step: SchoolStep): void {
    if (this.schoolDone || this.schoolSteps[step]) return;
    this.schoolSteps[step] = true;
    this.updateSchoolUi();
    if (this.schoolSteps.steer && this.schoolSteps.jump && this.schoolSteps.tuck) {
      window.clearTimeout(this.schoolHideTimer);
      this.schoolHideTimer = window.setTimeout(() => {
        if (this.schoolDone) return;
        this.markSchoolDone();
      }, 900);
    }
  }

  private updateSchoolUi(): void {
    let done = 0;
    for (const step of SCHOOL_ORDER) {
      if (this.schoolSteps[step]) done += 1;
    }
    const activeStep = SCHOOL_ORDER.find((step) => !this.schoolSteps[step]) ?? SCHOOL_ORDER[SCHOOL_ORDER.length - 1];
    const segments = this.root.querySelectorAll<HTMLElement>('.school-progress-bar i');
    segments.forEach((segment, index) => {
      segment.classList.toggle('is-done', index < done);
      segment.classList.toggle('is-active', index === done && done < 3);
    });
    const content = SCHOOL_CONTENT[activeStep];
    this.schoolTitle.textContent = content.title;
    this.schoolDetail.textContent = this.touch ? content.touch : content.keys;
  }

  private markSchoolDone(): void {
    this.schoolDone = true;
    this.schoolEl.hidden = true;
    window.clearTimeout(this.schoolHideTimer);
    try {
      sessionStorage.setItem('hart-ski-school-done', '1');
    } catch {
      // ignore storage errors
    }
  }

  // ---- abilities, lift, lie down, jump ----

  private activateAbility(key: AbilityKey): void {
    if (this.replayMode || this.onLift || this.ride.down > 0) return;
    if (this.lying) this.toggleLieDown(false);
    const slot = this.abilities[key];
    const config = ABILITY_CONFIG[key];
    if (slot.cooldown > 0) {
      this.showToast(`${config.name} recharging (${Math.ceil(slot.cooldown)}s)`);
      return;
    }
    slot.active = config.duration;
    slot.cooldown = config.cooldown;
    slot.duration = config.duration;
    slot.cooldownTotal = config.cooldown;
    this.audio.resume();
    if (key === 'wing') {
      if (this.ride.grounded || this.ride.rail) this.ride.jump(4.6);
      else this.ride.vy = Math.max(this.ride.vy, 4.6);
      this.audio.wing();
      this.showToast('Wing deployed — glide');
    } else if (key === 'suit') {
      this.audio.trick();
      this.showToast('Wingsuit on — faster, floatier airs');
    } else {
      this.ride.speed = Math.min(MAX_SPEED, this.ride.speed + 5.5);
      this.audio.drink();
      this.showToast('Energy drink — speed burst and boost refill');
    }
  }

  private updateAbilities(dt: number): void {
    for (const key of ABILITY_KEYS) {
      const slot = this.abilities[key];
      if (slot.cooldown > 0) slot.cooldown = Math.max(0, slot.cooldown - dt);
      if (slot.active > 0) slot.active = Math.max(0, slot.active - dt);
    }
  }

  private jumpDown(): void {
    if (this.paused) return;
    if (this.replayMode) {
      if (this.touch) this.toggleReplay();
      return;
    }
    if (this.lying) this.toggleLieDown(false);
    else if (this.onLift) this.dismountLift(false);
    else if ((this.ride.grounded || this.ride.rail) && this.ride.down === 0) {
      this.jumpCharging = true;
      this.jumpWindup = 0;
    }
  }

  private releaseJump(): void {
    this.jumpCharging = false;
    const charge = this.jumpWindup;
    this.jumpWindup = 0;
    const { ride } = this;
    if (this.replayMode || this.lying || this.onLift || ride.down > 0 || (!ride.grounded && !ride.rail)) return;
    ride.jump(4.4 + charge * 3.2);
    this.markSchoolStep('jump');
    this.audio.jump(charge);
    this.showToast(charge > 0.8 ? 'Big air!' : 'Jump');
  }

  /** Says what just happened, with a sound and any points. */
  private onRideEvent(event: RideEvent): void {
    switch (event.type) {
      case 'land': {
        if (event.airTime > 0.3) this.audio.land();
        const tricks: string[] = [];
        let points = 0;
        if (event.spinDeg > 0) {
          tricks.push(String(event.spinDeg));
          points += SPIN_POINTS[event.spinDeg] ?? event.spinDeg;
        }
        if (event.grabbed) {
          tricks.push(tricks.length > 0 ? 'grab' : 'Grab');
          points += 100;
        }
        if (points > 0) this.scoreTrick(tricks.join(' + '), points);
        else if (event.airTime > 0.6) this.showToast('Landed');
        break;
      }
      case 'rail':
        this.audio.rail();
        break;
      case 'rail-end':
        if (event.metres > 1) this.scoreTrick(`Rail, ${Math.round(event.metres)} m`, Math.round(event.metres) * 25);
        break;
      case 'pivot':
        this.showToast(this.ride.backwards ? 'Riding forwards' : 'Riding switch');
        break;
      case 'push':
        this.audio.push();
        break;
      case 'bump':
        this.audio.crash();
        this.showToast(BUMP_TEXT[event.cause]);
        break;
      case 'fall':
        this.jumpCharging = false;
        this.jumpWindup = 0;
        this.audio.crash();
        this.showToast(FALL_TEXT[event.cause]);
        break;
      default:
        break;
    }
  }

  private scoreTrick(name: string, points: number): void {
    this.score += points;
    this.showToast(`${name}! +${points}`);
    this.audio.trick();
  }

  /** The lift button: on when the rider could step onto one, or is riding one. */
  private updateLiftButton(): void {
    const near =
      !this.onLift && !this.replayMode && !this.lying && this.ride.speed < 4 &&
      this.hill.lifts.some(({ local }) => Math.hypot(local[0].x - this.ride.pos.x, local[0].z - this.ride.pos.z) < LIFT_NEAR_M);
    this.liftButton.hidden = !near && !this.onLift;
    const text = this.onLift ? 'Get off the lift' : 'Ride the lift';
    this.liftButton.innerHTML = this.touch ? text : `<kbd>L</kbd>${text}`;
  }

  private toggleLift(): void {
    if (this.replayMode) return;
    if (this.onLift) {
      this.dismountLift(false);
      return;
    }
    if (this.lying) this.toggleLieDown(false);
    const { lifts } = this.hill;
    let best: { liftName: string; line: Vec2[]; cumulative: number[]; s: number; total: number; dist: number } | null =
      null;
    for (const lift of lifts) {
      const line = resampleLine(lift.local, 2);
      const cumulative = cumulativeLengths(line);
      const total = cumulative[cumulative.length - 1] ?? 0;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len2 = dx * dx + dz * dz || 1;
        const t = clamp(((this.ride.pos.x - a.x) * dx + (this.ride.pos.z - a.z) * dz) / len2, 0, 1);
        const px = a.x + dx * t;
        const pz = a.z + dz * t;
        const dist = Math.hypot(this.ride.pos.x - px, this.ride.pos.z - pz);
        if (!best || dist < best.dist) {
          best = {
            liftName: lift.displayName,
            line,
            cumulative,
            s: cumulative[i - 1] + (cumulative[i] - cumulative[i - 1]) * t,
            total,
            dist,
          };
        }
      }
    }
    if (!best || best.dist > 70) {
      this.showToast('No lift nearby');
      return;
    }
    const startS = best.s > best.total * 0.55 ? 0 : best.s;
    this.onLift = {
      liftName: best.liftName,
      line: best.line,
      cumulative: best.cumulative,
      s: startS,
      total: best.total,
      speed: 5.2,
    };
    this.boosting = false;
    this.jumpCharging = false;
    this.jumpWindup = 0;
    this.currentRun = best.liftName;
    this.audio.resume();
    this.showToast(this.touch ? `On ${best.liftName}` : `On ${best.liftName} — L or Space to dismount`);
    const p = pointAlongWithCum(best.line, best.cumulative, this.onLift.s);
    this.ride.place(p.x, p.z, this.ride.heading);
    this.ride.y += 0.15;
    this.updateLiftButton();
    this.snapCamera();
  }

  private updateLiftRide(dt: number): void {
    const ride = this.onLift;
    if (!ride) return;
    ride.s += ride.speed * dt;
    if (ride.s >= ride.total) {
      this.dismountLift(true);
      return;
    }
    const p = pointAlongWithCum(ride.line, ride.cumulative, ride.s);
    const ahead = pointAlongWithCum(ride.line, ride.cumulative, Math.min(ride.total, ride.s + 1.5));
    this.ride.pos = { x: p.x, z: p.z };
    this.ride.y = this.hill.terrain.elevationAt(p.x, p.z) + 0.15;
    if (Math.hypot(ahead.x - p.x, ahead.z - p.z) > 1e-4) {
      this.ride.heading = Math.atan2(ahead.x - p.x, ahead.z - p.z);
    }
    this.ride.speed = ride.speed;
    if (!this.started) this.started = true;
    this.elapsed += dt;
    const spawnElevation = this.hill.terrain.elevationAt(this.spawn.x, this.spawn.z);
    this.maxDrop = Math.max(this.maxDrop, spawnElevation - this.ride.y);
    this.tuckAmount += (0 - this.tuckAmount) * ease(8, dt);
    this.lean += (0 - this.lean) * ease(8, dt);
    this.recordReplay(dt);
  }

  private dismountLift(reachedTop: boolean): void {
    const ride = this.onLift;
    if (!ride) return;
    this.onLift = null;
    const p = pointAlongWithCum(ride.line, ride.cumulative, ride.s);
    const s = this.hill.terrain.sample(p.x, p.z);
    this.ride.place(p.x, p.z, Math.atan2(-s.slopeX, -s.slopeZ));
    if (reachedTop) this.showToast(`${ride.liftName} — top`);
    this.updateRunInfo(0);
    this.snapCamera();
    this.updateSkierTransform(0);
    this.hudTimerAccum = 1;
    this.updateHud(0);
  }

  private toggleLieDown(force?: boolean): void {
    const next = force ?? !this.lying;
    if (next === this.lying) return;
    if (next && !this.onLift && (!this.ride.grounded || this.ride.down > 0)) {
      this.showToast('Land first');
      return;
    }
    if (next) {
      if (this.onLift) this.dismountLift(false);
      if (this.replayMode) this.exitReplay(true);
      this.lying = true;
      this.ride.place(this.ride.pos.x, this.ride.pos.z, this.ride.heading);
      this.boosting = false;
      this.jumpCharging = false;
      this.jumpWindup = 0;
      this.audio.resume();
      this.showToast('Resting — X or movement to stand');
    } else {
      this.lying = false;
      this.showToast('Up');
    }
    this.updateRunInfo(0);
    this.updateSkierTransform(0);
  }

  // ---- replay, clip, tuner ----

  private toggleReplay(): void {
    if (this.replayMode) {
      this.exitReplay(true);
      this.showToast('Replay ended');
      return;
    }
    if (this.onLift) {
      this.dismountLift(false);
    }
    if (this.replayFrames.length < 8) {
      this.showToast('Ride a little first to record a replay');
      return;
    }
    this.preReplay = {
      moment: this.moment(),
      boost: this.boost,
      maxDrop: this.maxDrop,
      elapsed: this.elapsed,
    };
    this.replayMode = true;
    this.replayCursor = 0;
    this.replayAccum = 0;
    this.lying = false;
    this.boosting = false;
    this.jumpCharging = false;
    this.jumpWindup = 0;
    this.replayBanner.hidden = false;
    this.replayBanner.textContent = this.touch ? 'Replay — tap Jump to exit' : 'Replay — press P to exit';
    this.showToast(this.touch ? 'Replay' : 'Replay — P to exit');
  }

  private exitReplay(restore: boolean): void {
    if (!this.replayMode) return;
    this.replayMode = false;
    this.replayBanner.hidden = true;
    if (restore && this.preReplay) {
      this.show(this.preReplay.moment);
      this.boost = this.preReplay.boost;
      this.maxDrop = this.preReplay.maxDrop;
      this.elapsed = this.preReplay.elapsed;
    }
    this.preReplay = null;
    this.replayMoment = null;
    this.updateSkierTransform(0);
    this.snapCamera();
    this.updateHud(0);
  }

  private recordReplay(dt: number): void {
    if (this.replayMode) return;
    this.replayRecordTimer += dt;
    if (this.replayRecordTimer < 1 / 12) return;
    this.replayRecordTimer = 0;
    this.replayFrames.push(this.moment());
    if (this.replayFrames.length > 600) this.replayFrames.shift();
  }

  private moment(): Moment {
    const { ride } = this;
    return {
      x: ride.pos.x,
      y: ride.y,
      z: ride.pos.z,
      vx: ride.vx,
      vy: ride.vy,
      vz: ride.vz,
      heading: ride.heading,
      turned: ride.turned,
      slide: ride.slide,
      plough: ride.plough,
      push: ride.push,
      down: ride.down,
      lean: this.lean,
      tuck: this.tuckAmount,
      grounded: ride.grounded || ride.rail !== null || this.onLift !== null,
      backwards: ride.backwards,
      grabbing: ride.grabbing,
      wing: this.abilities.wing.active > 0 && !this.onLift,
      suit: this.abilities.suit.active > 0 && !this.onLift,
    };
  }

  /** Puts the rider back as they were at a moment. */
  private show(m: Moment): void {
    const { ride } = this;
    ride.pos = { x: m.x, z: m.z };
    Object.assign(ride, {
      y: m.y, vx: m.vx, vy: m.vy, vz: m.vz, heading: m.heading, spin: m.turned, pivot: 0, slide: m.slide,
      plough: m.plough, push: m.push, down: m.down, grounded: m.grounded, backwards: m.backwards, grabbing: m.grabbing,
      rail: null,
    });
    this.lean = m.lean;
    this.tuckAmount = m.tuck;
  }

  private applyReplayFrame(moment: Moment): void {
    this.replayMoment = moment;
    this.show(moment);
    this.currentRun = 'Replay';
  }

  private updateReplay(dt: number): void {
    if (!this.replayMode) return;
    const frames = this.replayFrames;
    if (frames.length < 2) {
      this.exitReplay(true);
      return;
    }
    this.replayAccum += dt * 12;
    while (this.replayAccum >= 1) {
      this.replayAccum -= 1;
      this.replayCursor += 1;
      if (this.replayCursor >= frames.length - 1) {
        this.applyReplayFrame(frames[frames.length - 1]);
        this.exitReplay(false);
        this.showToast('Replay ended');
        return;
      }
    }
    const i = Math.max(0, Math.min(frames.length - 2, Math.floor(this.replayCursor)));
    const a = frames[i];
    const b = frames[i + 1];
    const t = clamp(this.replayCursor - i, 0, 1);
    this.applyReplayFrame(between(a, b, t));
    this.updateSkierTransform(0);
    this.updateCamera(dt);
    this.updateHud(dt);
  }

  private toggleClip(): void {
    if (this.clipRecording) {
      this.stopClip();
      return;
    }
    const canvas = this.canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream };
    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      this.showToast('Clip recording is not supported in this browser');
      return;
    }
    try {
      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      this.clipChunks = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) this.clipChunks.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(this.clipChunks, { type: mimeType });
        this.clipChunks = [];
        this.downloadClip(blob);
      };
      recorder.start();
      this.mediaRecorder = recorder;
      this.clipRecording = true;
      this.recIndicator.hidden = false;
      this.showToast('Clip recording — press Y to stop');
      window.clearTimeout(this.clipTimeout);
      this.clipTimeout = window.setTimeout(() => {
        if (this.clipRecording) this.stopClip();
      }, 15000);
    } catch {
      this.showToast('Could not start clip recording');
    }
  }

  private stopClip(announce = true): void {
    window.clearTimeout(this.clipTimeout);
    this.clipRecording = false;
    this.recIndicator.hidden = true;
    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    if (announce) this.showToast('Clip saved');
  }

  private downloadClip(blob: Blob): void {
    try {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `hart-ski-clip-${Date.now()}.webm`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch {
      // ignore download errors
    }
  }

  // ---- physics & camera ----

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.update(dt);
    this.draw();
    this.watchFrameRate(now);
    this.rafId = requestAnimationFrame(this.tick);
  };

  private draw(): void {
    this.sky.position.copy(this.camera.position);
    this.light.follow(this.ride.pos.x, this.ride.y, this.ride.pos.z);
    const { x, z } = this.ride.pos;
    this.forest?.update(x, z);
    this.forest?.keepInSight(this.camera, this.cameraMode === 'first-person' ? null : this.chest.set(x, this.ride.y + 0.9, z));
    this.post.render(this.scene, this.camera);
  }

  private frameStart = 0;

  /** Gives up sharpness, then contact shading, when two seconds in a row run slow. */
  private watchFrameRate(now: number): void {
    this.frameCount += 1;
    if (this.frameCount === 1) this.frameStart = now;
    const span = now - this.frameStart;
    if (span < 1000) return;
    const mean = span / Math.max(1, this.frameCount - 1);
    this.frameCount = 0;
    this.slowFrames = mean > 22 && document.visibilityState === 'visible' ? this.slowFrames + 1 : 0;
    if (this.slowFrames < 2) return;
    this.slowFrames = 0;
    if (this.pixelRatio > 1) {
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.35);
      this.resize();
    } else if (this.post.contactShading) {
      this.post.contactShading = false;
    }
  }

  private update(dt: number): void {
    if (this.paused) {
      this.audio.setMotion(0, true, false);
      this.audio.setBoost(false);
      return;
    }
    if (this.replayMode) {
      this.updateReplay(dt);
      return;
    }
    this.updateAbilities(dt);

    if (this.lying) {
      if (this.controls.wantsToMove) {
        this.toggleLieDown(false);
      }
      this.audio.setBoost(false);
      this.audio.setMotion(0, true, false);
      this.recordReplay(dt);
      this.updateSkierTransform(dt);
      this.updateCamera(dt);
      this.updateHud(dt);
      return;
    }

    if (this.onLift) {
      this.updateLiftRide(dt);
      this.audio.setBoost(false);
      this.audio.setMotion(this.ride.speed, false, true);
      this.updateSkierTransform(dt);
      this.updateCamera(dt);
      this.updateHud(dt);
      return;
    }

    const { ride } = this;
    const input = this.controls.read();
    if (this.started) {
      if (input.steer !== 0) this.markSchoolStep('steer');
      if (input.tuck) this.markSchoolStep('tuck');
    }

    // Boost meter (the energy drink keeps it topped up).
    const drinkActive = this.abilities.drink.active > 0;
    this.boosting = input.boost && ride.grounded && ride.down === 0 && !input.brake && (this.boost > 0.02 || drinkActive);
    if (drinkActive) this.boost = Math.min(1, this.boost + dt / 1.5);
    else if (this.boosting) this.boost = Math.max(0, this.boost - dt / 2.8);
    else this.boost = Math.min(1, this.boost + dt / 9);
    this.audio.setBoost(this.boosting);

    if (this.jumpCharging) {
      if (ride.grounded || ride.rail) this.jumpWindup = Math.min(1, this.jumpWindup + dt / 0.45);
      else if (this.jumpWindup > 0) this.jumpWindup = Math.max(0, this.jumpWindup - dt);
    }

    const extras = { wing: this.abilities.wing.active > 0, suit: this.abilities.suit.active > 0 };
    for (const event of ride.step(dt, { ...input, boost: this.boosting }, extras)) this.onRideEvent(event);
    this.groomed = this.ground.surfaceAt(ride.pos.x, ride.pos.z).groomed;

    // Timer, score and drop tracking.
    if (!this.started && (this.ride.speed > 0.35 || !this.ride.grounded)) this.started = true;
    if (this.started) this.elapsed += dt;
    const spawnElevation = this.hill.terrain.elevationAt(this.spawn.x, this.spawn.z);
    this.maxDrop = Math.max(this.maxDrop, spawnElevation - ride.y);

    // Update which run we are on, occasionally.
    this.runCheckTimer -= dt;
    if (this.runCheckTimer <= 0) {
      this.updateRunInfo(0);
      this.runCheckTimer = 0.15;
    }

    // Skier animation state.
    this.tuckAmount += ((input.tuck && ride.down === 0 ? 1 : 0) - this.tuckAmount) * ease(8, dt);
    this.lean += (ride.edge * clamp(ride.speed / 14, 0, 1) - this.lean) * ease(9, dt);

    const scrape = Math.max(Math.abs(ride.slide), ride.plough * 0.6, ride.down > 0 ? 0.8 : 0);
    this.audio.setMotion(ride.speed, ride.grounded, !ride.grounded, scrape);
    this.recordReplay(dt);
    this.updateSkierTransform(dt);
    this.updateSpray(dt);
    this.updateCamera(dt);
    this.updateHud(dt);
  }

  private updateRunInfo(_dt: number): void {
    this.updateLiftButton();
    if (this.onLift) {
      this.currentRun = this.onLift.liftName;
      return;
    }
    if (this.lying) {
      this.currentRun = 'Resting';
      return;
    }
    if (this.replayMode) {
      this.currentRun = 'Replay';
      return;
    }
    const p = this.ride.pos;
    let nearest = { name: '', distance: Infinity, halfWidthM: 0, color: '' };
    for (const run of this.hill.runs) {
      const d = distanceToLine(p, run.local);
      if (d < nearest.distance) {
        nearest = { name: run.displayName, distance: d, halfWidthM: groomingOf(run).halfWidthM, color: difficultyStyle(run.difficulty).color };
      }
    }
    this.nearestRunName = nearest.name;
    this.runDot.style.background = nearest.color;
    this.currentRun = nearest.distance <= nearest.halfWidthM + 0.5 ? nearest.name : 'Off-piste';
    for (const lift of this.hill.lifts) {
      if (distanceToLine(p, lift.local) <= 4 && this.currentRun !== 'Off-piste') {
        this.currentRun = lift.displayName;
        break;
      }
    }
  }

  private updateSkierTransform(dt: number): void {
    const { ride } = this;
    const m = this.replayMoment ?? this.moment();
    let { slopeX, slopeZ } = this.ground.slopeAt(m.x, m.z);
    if (ride.rail) {
      const tilt = m.vy / Math.max(0.5, ride.speed);
      slopeX = Math.sin(m.heading) * tilt;
      slopeZ = Math.cos(m.heading) * tilt;
    }
    this.rider.update(
      {
        ...m,
        normal: this.snowNormal.set(-slopeX, 1, -slopeZ).normalize(),
        speed: ride.speed,
        climb: m.vy,
        spin: m.turned,
        fallen: m.down > 0,
        windup: this.jumpCharging ? this.jumpWindup : 0,
        lying: this.lying,
        onLift: this.onLift !== null,
      },
      dt,
    );
    this.pressTracks();
  }

  /** Marks the snow under the board or skis: a thin deep line on edge, a wide scrape when sideways. */
  private pressTracks(): void {
    this.tracks.moveTo(this.ride.pos.x, this.ride.pos.z);
    const here = { x: this.ride.pos.x, z: this.ride.pos.z, heading: this.ride.heading };
    const from = this.lastTrack;
    this.lastTrack = this.ride.grounded || this.onLift ? here : null;
    if (!from || !this.lastTrack || Math.hypot(here.x - from.x, here.z - from.z) < 0.02) {
      if (from) this.lastTrack = from;
      return;
    }
    const { lean } = this;
    const { plough, down } = this.ride;
    const across = down > 0 ? 0.8 : Math.abs(this.ride.slide);
    const powder = this.groomed < 0.5;
    const depth = (powder ? 78 : 34) + Math.abs(lean) * 46;
    const onBoard = this.rider.currentGear === 'board';
    const lines: [number, number][] =
      across > 0.12
        ? [[0, 0.14 + across * (onBoard ? 0.5 : 0.4)]]
        : onBoard
          ? [[lean * 0.1, (powder ? 0.17 : 0.13) * (1 - Math.abs(lean) * 0.6)]]
          : [[-0.13 - plough * 0.16, 0.05 + plough * 0.15], [0.13 + plough * 0.16, 0.05 + plough * 0.15]];
    for (const [side, halfWidth] of lines) {
      const at = (p: typeof here) => [p.x - Math.cos(p.heading) * side, p.z + Math.sin(p.heading) * side] as const;
      const [ax, az] = at(from);
      const [bx, bz] = at(here);
      this.tracks.press(ax, az, bx, bz, halfWidth, depth * (1 - Math.min(0.45, Math.max(0, halfWidth - 0.15))));
    }
  }

  private updateSpray(dt: number): void {
    this.spray.update(dt);
    if (!this.ride.grounded || this.ride.speed < 2.5) return;
    const powder = this.groomed < 0.5;
    const carve = Math.abs(this.lean);
    const across = this.ride.down > 0 ? 1 : Math.abs(this.ride.slide);
    const scrape = across > 0.4;
    const strength =
      (across * 1.6 + this.ride.plough * 0.5 + carve * 0.75 * (1 - across) + (powder ? 0.45 : 0.06)) * Math.min(1, this.ride.speed / 14);
    this.sprayTimer += strength * 190 * dt;
    const fx = Math.sin(this.ride.heading);
    const fz = Math.cos(this.ride.heading);
    // Snow leaves from the outside of the turn.
    const out = !scrape && carve > 0.1 ? -Math.sign(this.lean) : 0;
    for (; this.sprayTimer >= 1; this.sprayTimer -= 1) {
      const side = out || (Math.random() < 0.5 ? -1 : 1);
      const along = (Math.random() - 0.7) * 1.1;
      const kick = (0.6 + Math.random()) * (scrape ? 3.2 : 1.1 + carve * 2.4);
      this.spray.emit(
        this.ride.pos.x + fx * along - fz * side * 0.14,
        this.ride.y + 0.05,
        this.ride.pos.z + fz * along + fx * side * 0.14,
        fx * this.ride.speed * (scrape ? 0.75 : 0.35) - fz * side * kick,
        0.5 + Math.random() * (scrape ? 2.6 : 1.5) * (0.5 + strength),
        fz * this.ride.speed * (scrape ? 0.75 : 0.35) + fx * side * kick,
        powder || scrape ? 0.3 : 0.12,
      );
    }
  }

  /** On an upright phone the rider would fill the screen, so the camera stands further back. */
  private get standBack(): number {
    return 1 + Math.max(0, 1 - this.camera.aspect) * 0.9;
  }

  private updateCamera(dt: number): void {
    const fx = Math.sin(this.ride.heading);
    const fz = Math.cos(this.ride.heading);
    const eye = new THREE.Vector3(this.ride.pos.x, this.ride.y, this.ride.pos.z);
    const tool = this.cameraMode;
    let desiredPos: THREE.Vector3;
    let desiredTarget: THREE.Vector3;

    if (tool === 'first-person') {
      desiredPos = new THREE.Vector3(eye.x + fx * 0.45, eye.y + 1.62, eye.z + fz * 0.45);
      desiredTarget = new THREE.Vector3(eye.x + fx * 14, eye.y + 1.25, eye.z + fz * 14);
      this.camera.position.copy(desiredPos);
      this.cameraTarget.copy(desiredTarget);
    } else if (this.controls.has('KeyV') && !this.lying) {
      const back = tool === 'wide' ? 16 : 8;
      const height = tool === 'wide' ? 5.5 : 3.4;
      desiredPos = new THREE.Vector3(eye.x + fx * back, eye.y + height, eye.z + fz * back);
      desiredTarget = new THREE.Vector3(eye.x - fx * 6, eye.y + 1.4, eye.z - fz * 6);
      this.camera.position.lerp(desiredPos, ease(6, dt));
      this.cameraTarget.lerp(desiredTarget, ease(8, dt));
    } else if (tool === 'wide') {
      const back = 10.5 + this.ride.speed * 0.1;
      const height = 5.6 + this.ride.speed * 0.04;
      desiredPos = new THREE.Vector3(eye.x - fx * back, eye.y + height, eye.z - fz * back);
      desiredTarget = new THREE.Vector3(eye.x + fx * 4.5, eye.y + 1.2, eye.z + fz * 4.5);
      this.camera.position.lerp(desiredPos, ease(3.4, dt));
      this.cameraTarget.lerp(desiredTarget, ease(5, dt));
    } else {
      const back = (3.35 + this.ride.speed * 0.045) * this.standBack;
      const height = (1.58 + this.ride.speed * 0.02) * this.standBack;
      desiredPos = new THREE.Vector3(eye.x - fx * back, eye.y + height, eye.z - fz * back);
      desiredTarget = new THREE.Vector3(eye.x + fx * 4.5, eye.y + 1.05, eye.z + fz * 4.5);
      this.camera.position.lerp(desiredPos, ease(4.6, dt));
      this.cameraTarget.lerp(desiredTarget, ease(6, dt));
    }
    this.keepCameraAboveSnow();
    this.camera.lookAt(this.cameraTarget);
  }

  private keepCameraAboveSnow(): void {
    const { position } = this.camera;
    const snow = this.hill.land.elevationAt(position.x, position.z) + shapedHeight(this.shapes, position.x, position.z);
    position.y = Math.max(position.y, snow + 0.7);
  }

  private snapCamera(): void {
    const fx = Math.sin(this.ride.heading);
    const fz = Math.cos(this.ride.heading);
    if (this.cameraMode === 'first-person') {
      this.camera.position.set(this.ride.pos.x + fx * 0.45, this.ride.y + 1.62, this.ride.pos.z + fz * 0.45);
      this.cameraTarget.set(this.ride.pos.x + fx * 14, this.ride.y + 1.25, this.ride.pos.z + fz * 14);
    } else {
      const back = this.cameraMode === 'wide' ? 10.5 : 3.6 * this.standBack;
      const height = this.cameraMode === 'wide' ? 5.6 : 1.75 * this.standBack;
      this.camera.position.set(this.ride.pos.x - fx * back, this.ride.y + height, this.ride.pos.z - fz * back);
      this.cameraTarget.set(this.ride.pos.x + fx * 4.5, this.ride.y + 1.05, this.ride.pos.z + fz * 4.5);
    }
    this.keepCameraAboveSnow();
    this.camera.lookAt(this.cameraTarget);
  }

  private updateHud(dt: number): void {
    this.hudTimerAccum += dt;
    const boostPct = clamp(this.boost, 0, 1);
    this.hudBoostFill.style.strokeDashoffset = `${113.1 * (1 - boostPct)}`;
    this.hudBoost.setAttribute('aria-valuenow', String(Math.round(boostPct * 100)));
    if (this.hudTimerAccum < 0.06) return;
    this.hudTimerAccum = 0;
    this.hudSpeed.textContent = String(Math.round(this.ride.speed * 3.6));
    this.hudTimer.textContent = formatTimer(this.elapsed);
    this.hudAltitude.textContent = `${Math.round(this.ride.y)} m`;
    this.hudDrop.textContent = `${Math.round(Math.max(0, this.maxDrop))} m`;
    this.hudScore.textContent = String(this.score);
    this.hudScoreCard.hidden = this.score <= 0;
    this.hudRun.textContent = this.currentRun || this.nearestRunName || '—';
    this.hudRun.classList.toggle('is-off-piste', this.currentRun === 'Off-piste');
    this.updateAbilityHud();
    this.boostButton.style.setProperty('--boost', String(boostPct));
    this.grabButton.textContent = this.ride.grounded || this.onLift ? 'Switch' : 'Grab';

    this.minimapTimer -= 0.06;
    if (this.minimapTimer <= 0) {
      this.minimapTimer = 0.06;
      this.drawMinimap();
    }
  }

  private updateAbilityHud(): void {
    for (const key of ABILITY_KEYS) {
      const el = this.abilityEls[key];
      const slot = this.abilities[key];
      let state = 'Ready';
      let progress = 1;
      let active = false;
      let cooling = false;
      if (slot.active > 0) {
        state = `${slot.active.toFixed(1)}s`;
        progress = slot.active / Math.max(0.01, slot.duration);
        active = true;
      } else if (slot.cooldown > 0) {
        state = `${Math.ceil(slot.cooldown)}s`;
        progress = 1 - slot.cooldown / Math.max(0.01, slot.cooldownTotal);
        cooling = true;
      }
      el.button.classList.toggle('is-active', active);
      el.button.classList.toggle('is-cooling', cooling);
      el.button.classList.toggle('is-idle', key !== 'wing' && !active && !cooling);
      el.state.textContent = state;
      el.fill.style.width = `${Math.round(clamp(progress, 0, 1) * 100)}%`;
    }
  }

  private buildMinimapStill(scale: number, dpr: number): HTMLCanvasElement | null {
    const { localWidth, localHeight } = this.hill.terrain;
    const width = (localWidth + MINIMAP_MARGIN_M * 2) * scale;
    const height = (localHeight + MINIMAP_MARGIN_M * 2) * scale;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * dpr);
    canvas.height = Math.ceil(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(dpr, dpr);
    this.mapRenderer.render(
      ctx,
      width,
      height,
      { scale, offsetX: MINIMAP_MARGIN_M * scale, offsetY: MINIMAP_MARGIN_M * scale },
      { ...DEFAULT_LAYER_STATE, showLabels: false, showBoundary: false, showScale: false, standingTrees: false },
      { route: this.route },
    );
    return canvas;
  }

  /** The map is drawn once, then only turned and moved: the way ahead is always up. */
  private drawMinimap(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(MINIMAP_PX * dpr);
    if (this.minimapCanvas.width !== px) {
      this.minimapCanvas.width = this.minimapCanvas.height = px;
      this.minimapStill = null;
    }
    const scale = MINIMAP_PX / MINIMAP_SPAN_M;
    this.minimapStill ??= this.buildMinimapStill(scale, dpr);
    if (!this.minimapStill) return;
    const ctx = this.minimapCtx;
    const { pos, heading } = this.ride;
    const turn = heading - Math.PI;
    const riderX = MINIMAP_PX / 2;
    const riderY = MINIMAP_PX * MINIMAP_RIDER_Y;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#eef3f9';
    ctx.fillRect(0, 0, MINIMAP_PX, MINIMAP_PX);
    ctx.save();
    ctx.translate(riderX, riderY);
    ctx.rotate(turn);
    ctx.drawImage(
      this.minimapStill,
      -(pos.x + MINIMAP_MARGIN_M) * scale,
      -(pos.z + MINIMAP_MARGIN_M) * scale,
      this.minimapStill.width / dpr,
      this.minimapStill.height / dpr,
    );
    ctx.restore();

    // What lies ahead of the rider.
    const cone = ctx.createRadialGradient(riderX, riderY, 8, riderX, riderY, 62);
    cone.addColorStop(0, 'rgba(217, 102, 47, 0.4)');
    cone.addColorStop(1, 'rgba(217, 102, 47, 0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(riderX, riderY);
    ctx.arc(riderX, riderY, 62, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(riderX, riderY - 12);
    ctx.lineTo(riderX + 8.5, riderY + 9);
    ctx.lineTo(riderX, riderY + 4.5);
    ctx.lineTo(riderX - 8.5, riderY + 9);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#d9662f';
    ctx.fill();

    // With no lift to board on the map, a sign on the rim points to the nearest.
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const half = MINIMAP_PX / 2;
    const boarding = this.hill.lifts.map(({ local: [foot] }) => {
      const dx = (foot.x - pos.x) * scale;
      const dz = (foot.z - pos.z) * scale;
      return { x: riderX + dx * cos - dz * sin - half, y: riderY + dx * sin + dz * cos - half, away: Math.hypot(dx, dz) };
    });
    if (boarding.length > 0 && boarding.every((foot) => Math.hypot(foot.x, foot.y) > half - 12)) {
      const nearest = boarding.reduce((a, b) => (b.away < a.away ? b : a));
      this.minimapBadge(Math.atan2(nearest.y, nearest.x), LIFT_COLOR, 'lift');
    }
    this.minimapBadge(turn - Math.PI / 2, '#252238', 'N');
  }

  /** A small round sign just inside the minimap's rim. */
  private minimapBadge(angle: number, colour: string, sign: 'N' | 'lift'): void {
    const ctx = this.minimapCtx;
    const reach = MINIMAP_PX / 2 - 13;
    ctx.save();
    ctx.translate(MINIMAP_PX / 2 + Math.cos(angle) * reach, MINIMAP_PX / 2 + Math.sin(angle) * reach);
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
    if (sign === 'N') {
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', 0, 0.8);
    } else {
      // A T-bar hanging from its cable.
      ctx.beginPath();
      ctx.moveTo(-5.5, -3);
      ctx.lineTo(5.5, -5.5);
      ctx.moveTo(0, -4.2);
      ctx.lineTo(0, 4.5);
      ctx.moveTo(-3.5, 4.5);
      ctx.lineTo(3.5, 4.5);
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }

  private resize(): void {
    const rect = this.container.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    if (width <= 1 || height <= 1) return;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.post.setSize(width, height, this.pixelRatio);
    this.spray.setViewport(height * this.pixelRatio, this.camera.fov);
    if (!this.running && this.active) this.draw();
  }

  /** Expose a few read-only values for tests/debugging without touching internals. */
  get debugState(): {
    speedKmh: number;
    elevation: number;
    run: string;
    active: boolean;
    /** True on the snow. */
    grounded: boolean;
    down: boolean;
    backwards: boolean;
    slide: number;
    plough: number;
    score: number;
    lying: boolean;
    onLift: boolean;
    replay: boolean;
  } {
    return {
      speedKmh: this.ride.speed * 3.6,
      elevation: this.ride.y,
      run: this.currentRun,
      active: this.active,
      grounded: this.ride.grounded,
      down: this.ride.down > 0,
      backwards: this.ride.backwards,
      slide: this.ride.slide,
      plough: this.ride.plough,
      score: this.score,
      lying: this.lying,
      onLift: this.onLift !== null,
      replay: this.replayMode,
    };
  }
}

/** The moment a share `t` of the way from one recorded moment to the next. */
function between(a: Moment, b: Moment, t: number): Moment {
  // Counters that wrap or reset between two moments hold still instead of unwinding.
  const mix = (from: number, to: number, reset = Infinity) => (Math.abs(to - from) > reset ? from : from + (to - from) * t);
  return {
    ...a,
    x: mix(a.x, b.x),
    y: mix(a.y, b.y),
    z: mix(a.z, b.z),
    vx: mix(a.vx, b.vx),
    vy: mix(a.vy, b.vy),
    vz: mix(a.vz, b.vz),
    heading: mix(a.heading, b.heading, 2),
    turned: mix(a.turned, b.turned, 2),
    slide: mix(a.slide, b.slide),
    plough: mix(a.plough, b.plough),
    push: mix(a.push, b.push, 0.5),
    lean: mix(a.lean, b.lean),
    tuck: mix(a.tuck, b.tuck),
  };
}

function resampleLine(line: Vec2[], step: number): Vec2[] {
  if (line.length < 2) return [...line];
  const out: Vec2[] = [];
  let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen <= 1e-6) continue;
    let d = carry;
    while (d < segLen) {
      const t = d / segLen;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      d += step;
    }
    carry = d - segLen;
  }
  out.push(line[line.length - 1]);
  return out;
}
