/**
 * 3D ride: the hill and the land around it, with arcade riding, abilities, tricks,
 * lift rides, replay, tuner, clip recording and sound. The world itself is built in
 * `world/`, the figure in `rider.ts`. Sound inputs follow Cold Smoke’s snapshot
 * (MIT, Copyright (c) 2026 Huisky, see NOTICE.md).
 */

import type { Hill } from '../hill/loadHill';
import { difficultyStyle } from '../hill/format';
import type { SkiRoute } from '../hill/router';
import type { Vec2 } from '../hill/types';
import { DEFAULT_LAYER_STATE, LIFT_COLOR, MapRenderer } from '../map/mapRenderer';
import { groomingOf } from '../hill/grooming';
import { RideAudio } from './audio';
import { Autopilot, legsOfRoute, legsOfRun, type WatchLeg } from './autopilot';
import { BareCrowns } from './bareCrowns';
import { Breathing } from './breath';
import { RideControls, type ThumbButton, type ThumbPhase } from './controls';
import { LiftRide } from './liftRide';
import { mapWindow, type MapWindow } from './minimapWindow';
import { FirstPerson, headLens, HEAD_NEAR_M, type HeadView } from './firstPerson';
import { firstRun } from './firstRun';
import { GogglesPane, GogglesSnow } from './gogglesSnow';
import { PhotoBar, pictureOf, saveFile } from './photoBar';
import { PhotoCamera } from './photoCamera';
import { PowderSink } from './powderSink';
import { besideTheRun, Recording, type Felt, type Moment } from './recording';
import { ReplayBar, REPLAY_RATES } from './replayBar';
import { mobilePixelRatio, RideQuality } from './rideQuality';
import type { Gear } from './rider';
import { SCHOOL_ORDER, schoolTip, stoodFor, type SchoolStep } from './rideSchool';
import { escapeHtml, formatGap, formatTimer } from './rideText';
import { browserTimes, placeDown, RunClock, type TimeStore } from './runTimes';
import { FinishCard, timesRows, writeTimes } from './timesBoard';
import {
  RIDE_CONDITIONS,
  RIDE_DRESS,
  RIDE_LAMP,
  RIDE_LENS,
  type LiftSeat,
  type RiderPose,
  type Point3,
  type RideConditions,
  type RideDress,
  type RideRenderer,
  type RideRendererFactory,
  type RideViewpoint,
  type RideWorld,
} from './rideRenderer';
import { BOUGHS_M, jumpCharge, MAX_SPEED, Riding, type FallCause, type RideEvent, type RideGround, type RideInput, type RideTuning, type Surface } from './riding';
import { breezeAt } from './breeze';
import { SnowThrown, type Throwing } from './snowThrown';
import { clearTrees, standingTrees } from './world/forest';
import type { LiftLine } from './world/lifts/liftLine';
import { planLifts } from './world/lifts/plan';
import { planNightLamps } from './world/nightPlan';
import { Others } from './world/others';
import { createRideGround } from './world/rideGround';
import { createRideStage } from './world/rideStage';
import { groomedLines, RunFields } from './world/runField';
import { shapedHeight, snowShapes, type SnowShape } from './world/snowShapes';
import { parkRails } from './world/village';

export { CABIN_DESIGNS, CABIN_PAINTS, linearRgb, RIDE_CONDITIONS, RIDE_DRESS, RIDE_LAMP, RIDE_LENS, RIDE_SUN } from './rideRenderer';
export { lampShare, NIGHT_LAMP, nearestLamps } from './world/nightPlan';
export { type OthersShown } from './world/others';
export { siderealDegrees, starsUp } from './world/nightSky';
export { createRideStage } from './world/rideStage';
export { clearTrees, LiftCarriers, NightParts, OtherPeopleParts, rideScenery, RiderFigure, routeMesh, SprayPuffs, SPRAY_PUFFS, type PlainMesh } from './rideParts';
export type { Gear } from './rider';
export type { ThumbPhase } from './controls';
export type { RunField } from './world/runField';
export type {
  BareCrown,
  CabinDesign,
  CabinPaint,
  LinearRgb,
  RideConditions,
  RideDress,
  Point3,
  RideRenderer,
  RideRendererFactory,
  RideRendererSetup,
  RiderPose,
  RideViewpoint,
  RideWorld,
} from './rideRenderer';

export interface RideStartOptions {
  /** Spawn point in local metres. Defaults to the top of the hill's first run (`firstRun.ts`). */
  start?: Vec2;
  heading?: number;
  runId?: string;
  /** A lift to be waiting for at `start`, its bottom: the ride opens with the way up. */
  liftId?: string;
  route?: SkiRoute | null;
  label?: string;
  /** To be watched: the rider goes down the run, or along the route, by themselves until the player steers. */
  watch?: boolean;
}

export type RideAction = 'respawn' | 'camera' | 'map' | 'gear' | 'lift' | 'replay' | 'photo' | 'lamp' | 'falls' | 'sound' | 'wind' | 'pause';
export type RideCommand = RideAction | 'wing' | 'resume' | 'tuner' | ThumbButton;

/** Hosts with their own pause sheet get a snapshot only when the ride stops. */
export interface RidePause {
  altitude: number;
  drop: number;
  times: { id: string; name: string; board: string | null; skis: string | null }[];
}

/** A host can supply native buttons. Steering and all game state stay with the rider. */
export interface RideControlState {
  visible: boolean;
  camera: string;
  skis: boolean;
  sound: boolean;
  wind: boolean;
  falls: boolean;
  lamp: boolean;
  lift: string;
  grab: boolean;
  boost: number;
  charge: number;
  wing: string;
  flying: boolean;
}

export interface RideCallbacks {
  onOpenMap: () => void;
  onControls?: (state: RideControlState) => void;
  onPause?: (snapshot: RidePause | null) => void;
  /** Takes the photo mode's picture where a page cannot save a file, as inside an app. Without it the browser saves it. */
  onPicture?: (picture: Blob, name: string) => void;
}

export interface RideViewOptions {
  /** Native hosts know they are on a phone even when a mouse or trackpad is connected. */
  mobile?: boolean;
  /** Addresses of music tracks. Without any there is only the sound of the snow. */
  music?: readonly string[];
  /** What draws the ride. Without one it is the ride's own picture, in three.js (`world/rideStage.ts`). */
  renderer?: RideRendererFactory;
  /** The light and weather to start under; the ride's own (`RIDE_CONDITIONS`) when absent. `setConditions` changes it. */
  conditions?: RideConditions;
  /** How the lifts look and which runs are lit; `RIDE_DRESS` when absent. `setDress` changes it. */
  dress?: RideDress;
}

type CameraMode = 'chase' | 'wide' | 'low' | 'side' | 'front' | 'first-person' | 'beside' | 'round';
const CAMERAS: readonly CameraMode[] = ['chase', 'wide', 'low', 'side', 'front', 'first-person'];
/** A replay has two more: cameras that stand beside the run, and one that goes round the rider. */
const REPLAY_CAMERAS: readonly CameraMode[] = ['beside', 'round', ...CAMERAS];
const CAMERA_NAMES: Record<CameraMode, string> = {
  chase: 'Chase camera',
  wide: 'Wide camera',
  low: 'Low camera',
  side: 'Side camera',
  front: 'Front camera',
  'first-person': 'First person',
  beside: 'Beside the run',
  round: 'Round the rider',
};
/** How much the lens opens at full speed, degrees, and the speeds it opens between, m/s. */
const SPEED_LENS = { degrees: 8, from: 12, to: 31 };
/** A jump that will last at least this long eases time down to this share of itself until the landing. */
const BIG_AIR = { seconds: 1, time: 0.82 };
/** After a pause the ride picks up from this share of its pace, over this long, so nobody is dropped into it. */
const PICK_UP = { from: 0.3, seconds: 0.8 };
/** A replay opens this long before its end, and the arrow keys move it by this, seconds. */
const REPLAY_OPENS_S = 30;
const REPLAY_STEP_S = 2;
/** The widest picture saved, in pixels. */
const PICTURE_WIDE_PX = 3840;
/** Within this of a tree run into, the tree is that one, metres. */
const HIT_REACH_M = 1.5;
/** How high a rider's shoulders and arms take the snow off the branches, metres. */
const BRUSHED_M = 2.1;
/** How much of its snow a tree loses to a gust, and to somebody running into it. */
const GUST_BARES = 0.6;
const HIT_BARES = 0.92;
/** A landing harder than this puts snow on the goggles, m/s. */
const SPLASH_MPS = 3.5;
/** A trunk closer than this going by is heard, metres. */
const PASS_M = 5;
type AbilityKey = 'wing' | 'suit' | 'drink';

interface AbilitySlot {
  active: number;
  cooldown: number;
  duration: number;
  cooldownTotal: number;
}

interface PreReplayState {
  moment: Moment;
  boost: number;
  maxDrop: number;
  elapsed: number;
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
  // The wing folds on command or touchdown, even on a descent lasting several minutes.
  wing: { name: 'Wing', duration: Infinity, cooldown: 10 },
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
const BUMP_TEXT: Record<FallCause, string> = { ...FALL_TEXT, tree: 'Clipped a tree' };
const SPIN_POINTS: Record<number, number> = { 180: 150, 360: 300, 540: 500, 720: 800 };
/** How close to the bottom of a lift its button shows, metres. */
const LIFT_NEAR_M = 25;
/** The L key takes the nearest lift whose line is this near. */
const LIFT_REACH_M = 70;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
/** How hard it blows, for the ear: 1 a still day. */
const windOf = ({ weather }: RideConditions) => (weather === 'snow' ? 1.9 : weather === 'rain' ? 1.6 : weather === 'overcast' ? 1.2 : 1);
/** How bright snow on the goggles is, 0 to 1. */
const daylightIn = ({ sun }: RideConditions) => clamp((sun.elevationDegrees + 7) / 13, 0.06, 1);
/** Clear and by day: crystals hang in the air. */
const glittersIn = ({ weather, sun }: RideConditions) => weather === 'clear' && sun.elevationDegrees > -1;
/** Moves a point a share `t` of the way to another: all the way at 1. */
function moveTowards(p: Point3, to: Point3, t: number): void {
  p.x += (to.x - p.x) * t;
  p.y += (to.y - p.y) * t;
  p.z += (to.z - p.z) * t;
}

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

/** Who the ground and trees are from, short, from the package's attribution (LiDARBC, NRCan). */
function groundCredits(hill: Hill): string {
  const short = (a: { id: string; name: string }) =>
    a.id === 'chmv2' ? 'Meta & WRI' : a.id === 'lidarbc' ? 'LiDARBC' : /natural resources canada/i.test(a.name) ? 'NRCan' : a.name;
  const names = (hill.meta.attribution ?? []).filter((a) => a.id !== 'osm').map(short);
  return [...new Set(names)].join(' · ');
}

export class RideView {
  private readonly container: HTMLElement;
  private readonly hill: Hill;
  private readonly callbacks: RideCallbacks;
  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  /** What draws the ride. Everything it is told is plain numbers. */
  private readonly stage: RideRenderer;
  /** Width over height of the picture. */
  private aspect = 1;
  private lastTrack: { x: number; z: number; heading: number } | null = null;
  private readonly quality: RideQuality;
  private pixelRatio = 1;
  private minimapStill: { canvas: HTMLCanvasElement; part: MapWindow } | null = null;
  private readonly ground: RideGround;
  private readonly shapes: SnowShape[];
  private readonly lifts: LiftLine[];
  private readonly fields: RunFields;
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
  private readonly replayBar: ReplayBar;
  private readonly photoBar: PhotoBar;
  private readonly finishCard: FinishCard;
  private readonly hudRunTime: HTMLElement;
  private readonly timesList: HTMLElement;
  private readonly lampLabel: HTMLElement;
  private readonly recIndicator: HTMLElement;
  private readonly soundLabel: HTMLElement;
  private readonly windButton: HTMLButtonElement;
  private readonly fallsLabel: HTMLElement;
  private readonly brakeHelp: NodeListOf<HTMLElement>;
  private readonly liftButton: HTMLButtonElement;
  private readonly grabButton: HTMLElement;
  private readonly boostButton: HTMLElement;
  private readonly abilityEls: Record<AbilityKey, { button: HTMLButtonElement; state: HTMLElement; fill: HTMLElement }>;
  private readonly audio: RideAudio;
  private active = false;
  private running = false;
  private rafId = 0;
  private lastTime = 0;
  private route: SkiRoute | null = null;

  private boost = 1;
  private boosting = false;
  /** Lean into the turn, -1 left to 1 right. */
  private lean = 0;
  private felt: Felt = { airTime: 0, airLeft: 0, impact: 0, landed: 9, pole: 0, poled: 9, brush: 0, brushed: 9 };
  private tuckAmount = 0;
  /** Null between presses. A release at zero seconds still gives a hop. */
  private jumpHeld: number | null = null;
  private shownCharge = 0;
  private readonly chargeRing: HTMLElement;
  private readonly jumpButton: HTMLElement;
  private lying = false;
  private onLift: LiftRide | null = null;
  /** How the lift carries the rider now. */
  private liftSeat: LiftSeat | undefined;
  private score = 0;
  private elapsed = 0;
  /** The hill's own time, seconds: where the lifts' chairs are. A replay puts it back to the moment shown. */
  private clock = 0;
  private started = false;
  private maxDrop = 0;
  private currentRun = '';
  private nearestRunName = '';
  private surface: Surface = { groomed: 1, firm: 0.4 };
  private runCheckTimer = 0;
  private cameraMode: CameraMode = 'chase';
  /** What is drawn from: the camera, turned by where the player is looking. */
  private readonly seen = { eye: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 } };
  private lens: number = RIDE_LENS.verticalFovDegrees;
  private readonly steadyLens = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly firstPerson = new FirstPerson('board', this.steadyLens);
  /** What the rider's own eyes see; kept only while the picture is theirs. */
  private head: HeadView | null = null;
  private readonly sink = new PowderSink();
  private readonly goggles = new GogglesSnow();
  private readonly gogglesPane = new GogglesPane();
  private splashed = 0;
  private readonly breathing = new Breathing();
  private readonly bare = new BareCrowns();
  private bareWait = 0;
  /** Rides by itself while it is there. */
  private autopilot: Autopilot | null = null;
  private watched: WatchLeg[] = [];
  /** How fast time runs: slower through a big jump, and for a moment after a pause. */
  private pace = 1;
  private picksUp = 1;
  private headingWas = 0;
  private lateral = 0;
  private forest = 0;
  private passed: { x: number; z: number } | null = null;
  private wind = 1;
  private breeze = breezeAt(0, 'clear');
  private readonly eye: Point3 = { x: 0, y: 0, z: 0 };
  private readonly cameraTarget: Point3 = { x: 0, y: 0, z: 0 };
  private readonly thrown = new SnowThrown((...snow) => this.stage.throwSnow(...snow));
  private glitters = false;
  /** Seconds of full gust until the next tree lets its snow go. */
  private shedWait = 0.5;
  private hudTimerAccum = 0;
  private minimapTimer = 0;
  private toastTimeout = 0;
  private readonly abilities: Record<AbilityKey, AbilitySlot> = createAbilitySlots();
  private readonly tuning: RideTuning = { gravityScale: 1, dragScale: 1, turnScale: 1, boostStrength: 1, falls: true };
  private readonly recording = new Recording();
  private replayMoment: Moment | null = null;
  private replayMode = false;
  private replayClock = 0;
  private replayRate = 1;
  private replayPlaying = true;
  /** The camera the ride had before a replay. */
  private rideCamera: CameraMode = 'chase';
  private shotLens: number | null = null;
  /** A picture being taken: everything stands still, and its camera goes where it is put. */
  private photo: PhotoCamera | null = null;
  private photoMoved = true;
  private conditions: RideConditions;
  private readonly world: RideWorld;
  /** The headlamp as the player set it; null: by the light. */
  private lampSet: boolean | null = null;
  private readonly lampAim = { yaw: 0, pitch: -0.2 };
  private readonly times: TimeStore;
  private readonly runClock: RunClock;
  private preReplay: PreReplayState | null = null;
  private clipRecording = false;
  private mediaRecorder: MediaRecorder | null = null;
  private clipChunks: Blob[] = [];
  private clipTimeout = 0;
  private schoolDone = false;
  private schoolHideTimer = 0;
  private paused = false;
  private readonly schoolSteps: Record<SchoolStep, boolean> = { steer: false, jump: false, tuck: false };
  /** How long the rider has stood still, seconds. */
  private stood = 0;
  private spawn: { x: number; z: number; heading: number; label: string } = {
    x: 0,
    z: 0,
    heading: 0,
    label: '',
  };

  constructor(container: HTMLElement, hill: Hill, callbacks: RideCallbacks, options: RideViewOptions = {}) {
    this.quality = new RideQuality(options.mobile ?? window.matchMedia('(pointer: coarse)').matches);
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
        <span class="hud-run-time" hidden></span>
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
        <button type="button" class="ability-btn ability-btn-wing" data-ability="wing" aria-label="Wing ability (G)" aria-pressed="false" title="G to open or fold the wing · W to dive · S to flare">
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
      <div class="ride-hud jump-charge" role="progressbar" aria-label="Jump charge" aria-valuenow="0" hidden>Jump</div>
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
        <span>${escapeHtml(groundCredits(hill))}</span>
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
            <span><kbd>Space</kbd> tap to hop, hold and release to jump, or hold through a lip</span>
            <span><kbd>Shift</kbd>/<kbd>J</kbd>/<kbd>K</kbd> grab in the air; on the snow, turn backwards (switch)</span>
            <span><kbd>E</kbd>/<kbd>B</kbd> boost · <kbd>G</kbd> wing · <kbd>F</kbd> suit · <kbd>Q</kbd> drink</span>
            <span>In flight, steer to bank · <kbd>W</kbd> dive · <kbd>S</kbd> flare · <kbd>G</kbd> fold wing</span>
            <span>Drag to look around · <kbd>V</kbd> look back · <kbd>L</kbd> lift · <kbd>X</kbd> lie down</span>
            <span><kbd>C</kbd> camera · <kbd>R</kbd> respawn · <kbd>H</kbd> HUD</span>
            <span><kbd>P</kbd> replay · <kbd>O</kbd> photo · <kbd>Y</kbd> clip · <kbd>I</kbd> headlamp</span>
            <span><kbd>T</kbd> tuner · <kbd>U</kbd> sound</span>
            <span><kbd>Z</kbd> snowboard or skis · <kbd>M</kbd> trail map</span>
          </div>
          <div class="pause-controls pause-controls-touch">
            <span><b>Left thumb</b> drag to steer; in the air, spin</span>
            <span><b>Push up</b> tuck, and push along the flat</span>
            <span><b>Pull down</b> <span class="help-brake"></span></span>
            <span><b>Jump</b> tap to hop, hold and release to jump, or hold through a lip</span>
            <span><b>Wing</b> tap to open or fold. Steer to bank, push up to dive and pull down to flare.</span>
            <span><b>Drag the view</b> look around</span>
            <span><b>Switch</b> ride backwards; in the air it is <b>Grab</b></span>
          </div>
          <div class="pause-actions">
            <button type="button" class="ride-btn" data-action="respawn">Respawn</button>
            <button type="button" class="ride-btn" data-action="camera">Camera · <span class="hud-camera-value">Chase camera</span></button>
            <button type="button" class="ride-btn" data-action="gear">Ride on · <span class="hud-gear-value">Snowboard</span></button>
            <button type="button" class="ride-btn" data-action="sound"><span class="sound-label">Sound</span></button>
            <button type="button" class="ride-btn" data-action="wind" aria-label="Wind sound" aria-pressed="true">Wind · Dynamic</button>
            <button type="button" class="ride-btn" data-action="falls">Falls · <span class="falls-label">On</span></button>
            <button type="button" class="ride-btn" data-action="lamp">Headlamp · <span class="lamp-label">Off</span></button>
            <button type="button" class="ride-btn" data-action="replay">Replay</button>
            <button type="button" class="ride-btn" data-action="photo">Photo</button>
            <button type="button" class="ride-btn" data-action="times" aria-expanded="false">Best times</button>
            <button type="button" class="ride-btn" data-tuner-open>Tuner</button>
            <button type="button" class="ride-btn is-main" data-action="map">Trail map</button>
          </div>
          <div class="ride-times" hidden></div>
        </div>
      </div>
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
    this.canvas.after(this.gogglesPane.element);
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
    this.hudRunTime = q<HTMLElement>('.hud-run-time');
    this.timesList = q<HTMLElement>('.ride-times');
    this.lampLabel = q<HTMLElement>('.lamp-label');
    this.replayBar = new ReplayBar({
      play: () => this.playReplay(),
      seek: (share) => this.seekReplay(this.recording.start + share * (this.recording.end - this.recording.start)),
      rate: (rate) => this.setReplayRate(rate),
      camera: () => this.cycleCamera(),
      photo: () => this.togglePhoto(),
      exit: () => this.toggleReplay(),
    });
    this.photoBar = new PhotoBar(this.root, {
      take: () => void this.takePicture(),
      exit: () => this.togglePhoto(),
      moved: () => {
        this.photoMoved = true;
      },
    });
    this.finishCard = new FinishCard({
      again: (runId) => this.start({ runId }),
      replay: () => this.toggleReplay(),
    });
    this.root.append(this.replayBar.element, this.photoBar.element, this.finishCard.element);
    this.times = browserTimes(hill.meta.id);
    this.runClock = new RunClock(
      hill.runs.map((run) => ({ id: run.id, name: run.displayName, local: run.local, halfWidthM: groomingOf(run).halfWidthM })),
      this.times,
    );
    this.recIndicator = q<HTMLElement>('.ride-rec-indicator');
    this.soundLabel = q<HTMLElement>('.sound-label');
    this.windButton = q<HTMLButtonElement>('[data-action="wind"]');
    this.fallsLabel = q<HTMLElement>('.falls-label');
    this.brakeHelp = this.root.querySelectorAll<HTMLElement>('.help-brake');
    this.liftButton = q<HTMLButtonElement>('.hud-lift-btn');
    this.grabButton = q<HTMLElement>('[data-touch="grab"]');
    this.chargeRing = q<HTMLElement>('.jump-charge');
    this.jumpButton = q<HTMLElement>('[data-touch="jump"]');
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

    // The ride and its picture are made from one reading of the hill.
    const fields = new RunFields(groomedLines(hill.runs), hill.terrain.localWidth, hill.terrain.localHeight);
    const surveyedTrees = clearTrees(hill);
    const dress = options.dress ?? RIDE_DRESS;
    const stands = { trees: standingTrees(hill, surveyedTrees), lifts: planLifts(hill), shapes: snowShapes(hill.runs) };
    const world: RideWorld = {
      field: fields.field,
      fields,
      surveyedTrees,
      ...stands,
      rails: parkRails(hill),
      dress,
      lamps: planNightLamps(hill, stands, dress.floodlights),
      others: new Others(hill, stands, dress.others),
    };
    this.world = world;
    this.shapes = world.shapes;
    this.lifts = world.lifts;
    this.fields = fields;
    // Asked at every step: an engine that fails hands over to the ride's own picture where the rider is.
    this.ground = createRideGround(hill, world, () => this.stage?.fullHeightTrees ?? false);
    this.ride = new Riding(this.ground, this.tuning);
    this.stage = (options.renderer ?? createRideStage)({
      canvas: this.canvas,
      hill,
      world,
      lowPower: this.quality.mobile,
      conditions: options.conditions ?? RIDE_CONDITIONS,
    });
    this.conditions = options.conditions ?? RIDE_CONDITIONS;
    this.wind = windOf(this.conditions);
    this.glitters = glittersIn(this.conditions);
    this.showLampState();
    // `?measure` in the address hands the ride to a measuring script (README, "Testing"); nothing else reads it.
    if (new URLSearchParams(location.search).has('measure')) Object.assign(window, { hartRide: this });

    let gear: Gear = 'board';
    try {
      if (localStorage.getItem('hart-ski-gear') === 'skis') gear = 'skis';
    } catch {
      // Private browsing: start on the board.
    }
    this.setGear(gear);
    try {
      if (localStorage.getItem('hart-ski-wind') === 'off') this.setWindSound(false);
      if (localStorage.getItem('hart-ski-falls') === 'off') this.setFalls(false);
    } catch {
      // Keep the defaults when storage is unavailable.
    }

    try {
      this.schoolDone = sessionStorage.getItem('hart-ski-school-done') === '1';
    } catch {
      this.schoolDone = false;
    }

    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.bindUi();
    this.controls = new RideControls(this.root, {
      onJumpDown: () => this.jumpDown(),
      onJumpUp: (cancelled) => {
        if (cancelled) this.jumpHeld = null;
        else this.releaseJump();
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
    this.root.addEventListener('pointerdown', this.onRootGesture, { passive: true });
    // In a newly opened web view the first touch may grant audio playback only on release.
    this.root.addEventListener('pointerup', this.onRootGesture, { passive: true, once: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('focus', this.onWindowFocus);
  }

  private setGear(gear: Gear): void {
    this.stage.setGear(gear);
    this.firstPerson.setGear(gear);
    this.ride.gear = gear;
    this.hudGear.textContent = gear === 'board' ? 'Snowboard' : 'Skis';
    this.brakeHelp.forEach((el) => {
      el.textContent = `${gear === 'board' ? 'slide sideways to a stop' : 'snowplough; with a turn, stop sideways'}; inside a turn, drive the edges`;
    });
  }

  private setFalls(on: boolean): void {
    this.tuning.falls = on;
    this.fallsLabel.textContent = on ? 'On' : 'Off';
  }

  private toggleGear(): void {
    const gear: Gear = this.ride.gear === 'board' ? 'skis' : 'board';
    this.runClock.stop();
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
    const route = this.route;
    if (!route || route.geometry.length < 2) {
      this.stage.setRoute(null);
      return;
    }
    const { terrain } = this.hill;
    const points: Point3[] = [];
    for (let i = 1; i < route.geometry.length; i++) {
      const a = route.geometry[i - 1];
      const b = route.geometry[i];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const parts = Math.max(1, Math.ceil(len / 4));
      for (let k = i === 1 ? 0 : 1; k <= parts; k++) {
        const t = k / parts;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        points.push({ x, y: terrain.elevationAt(x, z) + 0.55, z });
      }
    }
    this.stage.setRoute(points);
  }

  // ---- public API ----

  /** Draws under other light and weather from the next picture; the ride and the rider carry on as they are. */
  setConditions(conditions: RideConditions): void {
    this.stage.setConditions(conditions);
    this.conditions = conditions;
    this.wind = windOf(conditions);
    this.glitters = glittersIn(conditions);
    this.photoMoved = true;
    this.showLampState();
    if (!this.running && this.active) this.draw();
  }

  /** Paints the cabins, lights the runs and brings other people another way from the next picture; the ride carries on where it is. */
  setDress(dress: RideDress): void {
    const { world, hill } = this;
    const was = world.dress;
    if (was.floodlights === dress.floodlights && was.cabin === dress.cabin && was.cabinPaint === dress.cabinPaint && was.others === dress.others) return;
    if (was.floodlights !== dress.floodlights) world.lamps = planNightLamps(hill, world, dress.floodlights);
    if (was.others !== dress.others) world.others = new Others(hill, world, dress.others);
    world.dress = dress;
    this.stage.setDress?.();
    this.photoMoved = true;
    if (!this.running && this.active) this.draw();
  }

  setRoute(route: SkiRoute | null): void {
    this.route = route;
    this.minimapStill = null;
    this.updateRouteLine();
  }

  setActive(active: boolean): void {
    this.quality.reset();
    this.active = active;
    this.audio.setPaused(!active || this.paused);
    if (active) {
      this.resize();
      this.lastTime = performance.now();
      if (!this.running) {
        this.running = true;
        this.rafId = requestAnimationFrame(this.tick);
      }
    } else {
      this.controls.clear();
      this.jumpHeld = null;
      this.boosting = false;
      this.audio.setBoost(false);
      this.running = false;
      cancelAnimationFrame(this.rafId);
    }
  }

  start(options: RideStartOptions = {}): void {
    this.audio.resume();
    this.setPaused(false, true);
    this.leavePhoto();
    this.finishCard.hide();
    if (this.clipRecording) this.stopClip();
    if (this.replayMode) this.exitReplay();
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
      const chosenRun = this.hill.runs.find((r) => r.id === options.runId) ?? firstRun(this.hill);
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
    this.watched = !options.watch ? []
      : options.route ? legsOfRoute(this.hill, options.route)
      : legsOfRun(this.hill, options.runId ?? firstRun(this.hill)?.id ?? '');
    this.resetToSpawn(true);
    this.watch();
    const lift = options.liftId ? this.lifts.findIndex((line) => line.id === options.liftId) : -1;
    if (lift >= 0) this.boardLift(lift);
    this.showSchoolIfNeeded();
    this.publishControls();
  }

  respawn(): void {
    if (this.replayMode) this.exitReplay();
    this.forgetLift();
    if (this.lying) this.lying = false;
    const watching = this.autopilot !== null;
    this.resetToSpawn(false);
    this.showToast(`Respawn: ${this.spawn.label || 'hill'}`);
    if (watching) this.watch();
  }

  /** Sets the rider off by themselves along what was asked for, if anything was. */
  private watch(): void {
    if (this.watched.length === 0) return;
    this.autopilot = new Autopilot(this.watched, this.ground);
    this.showToast(this.touch ? 'Watching — steer to take over' : 'Watching — A, D or arrows to take over');
  }

  /** The player has it from here. */
  private takeOver(message = 'Yours to ride'): void {
    if (!this.autopilot) return;
    this.autopilot = null;
    // No best time for a run somebody else began.
    this.runClock.stop();
    this.showToast(message);
    this.showSchoolIfNeeded();
  }

  /** What the rider does by themselves this moment; nothing when they are put elsewhere or are done. */
  private piloted(dt: number): RideInput | null {
    const { autopilot, ride } = this;
    if (!autopilot) return null;
    const next = autopilot.next(dt, ride);
    if (next.kind === 'input') return next.input;
    if (next.kind === 'lift') {
      const index = this.lifts.findIndex((line) => line.id === next.id);
      if (index >= 0) this.boardLift(index);
      else autopilot.leftLift();
    } else if (next.kind === 'put') {
      ride.place(next.x, next.z, next.heading);
      this.lastTrack = null;
      this.updateSkierTransform(0);
      this.snapCamera();
      if (next.why === 'foot') this.showToast('On foot to the next part');
    } else this.takeOver('That was it — ride on, or R to see it again');
    return null;
  }

  private resetToSpawn(resetTimer: boolean): void {
    this.ride.place(this.spawn.x, this.spawn.z, this.spawn.heading);
    this.boost = 1;
    this.boosting = false;
    this.jumpHeld = null;
    this.lean = 0;
    this.tuckAmount = 0;
    this.lying = false;
    this.forgetLift();
    for (const key of ABILITY_KEYS) {
      this.abilities[key].active = 0;
      this.abilities[key].cooldown = 0;
    }
    this.lastTrack = null;
    this.autopilot = null;
    this.runClock.stop();
    this.stage.clearSnow();
    this.goggles.clear();
    this.surface = this.ground.surfaceAt(this.spawn.x, this.spawn.z);
    if (resetTimer) this.stage.clearTracks();
    if (resetTimer) {
      this.bare.clear();
      this.bareWait = 0;
      this.elapsed = 0;
      this.started = false;
      this.maxDrop = 0;
      this.score = 0;
      this.recording.clear();
      this.schoolSteps.steer = false;
      this.schoolSteps.jump = false;
      this.schoolSteps.tuck = false;
      this.stood = 0;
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
    window.removeEventListener('focus', this.onWindowFocus);
    this.stopClip(false);
    this.photoBar.close();
    this.finishCard.hide();
    window.clearTimeout(this.toastTimeout);
    window.clearTimeout(this.schoolHideTimer);
    this.audio.dispose();
    this.root.remove();
    this.stage.dispose();
  }

  // ---- UI/input ----

  private nextControls = 0;
  private previousControls = '';

  // The host doesn't need a frame stream. Send changed button labels and meters only.
  private publishControls(): void {
    if (!this.callbacks.onControls) return;
    const state: RideControlState = {
      visible: !this.paused && !this.photo && !this.replayMode && !!this.tunerPanel.hidden && !this.root.classList.contains('is-hud-hidden'),
      camera: CAMERA_NAMES[this.cameraMode],
      skis: this.ride.gear === 'skis',
      sound: !this.audio.isMuted,
      wind: this.audio.windEnabled,
      falls: this.tuning.falls,
      lamp: this.lampOn,
      lift: this.liftButton.hidden ? '' : this.liftButton.textContent ?? '',
      grab: this.grabButton.textContent === 'Grab',
      boost: Math.round(clamp(this.boost, 0, 1) * 100),
      charge: Math.round(jumpCharge(this.jumpHeld ?? 0) * 100),
      wing: this.abilityEls.wing.state.textContent || 'Ready',
      flying: this.abilities.wing.active > 0,
    };
    const key = JSON.stringify(state);
    if (key === this.previousControls) return;
    this.previousControls = key;
    this.callbacks.onControls(state);
  }

  command(action: RideCommand, phase?: ThumbPhase): void {
    if (action === 'jump' || action === 'boost' || action === 'grab') {
      if (!phase || (phase === 'down' && (!this.active || this.paused || this.photo || this.replayMode))) return;
      if (phase === 'down') this.audio.resume();
      this.controls.press(action, phase);
    } else {
      this.audio.resume();
      if (action === 'respawn') {
        if (this.paused) this.setPaused(false, true);
        this.respawn();
      } else if (action === 'camera') this.cycleCamera();
      else if (action === 'map') this.callbacks.onOpenMap();
      else if (action === 'gear') this.toggleGear();
      else if (action === 'lift') this.toggleLift();
      else if (action === 'wing') this.activateAbility('wing');
      else if (action === 'replay') {
        this.setPaused(false, true);
        this.toggleReplay();
      } else if (action === 'photo') {
        this.setPaused(false, true);
        this.togglePhoto();
      } else if (action === 'lamp') this.toggleLamp();
      else if (action === 'falls') {
        this.setFalls(!this.tuning.falls);
        try {
          localStorage.setItem('hart-ski-falls', this.tuning.falls ? 'on' : 'off');
        } catch {
          // The choice lasts for this visit only.
        }
      } else if (action === 'sound') this.toggleMute();
      else if (action === 'wind') {
        this.setWindSound(!this.audio.windEnabled);
        try {
          localStorage.setItem('hart-ski-wind', this.audio.windEnabled ? 'on' : 'off');
        } catch {
          // The choice lasts for this visit only.
        }
      } else if (action === 'pause') this.setPaused(!this.paused);
      else if (action === 'resume') this.setPaused(false);
      else if (action === 'tuner') {
        this.tunerPanel.hidden = false;
        this.setPaused(false, true);
      }
    }
    this.publishControls();
  }

  private bindUi(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        const action = button.dataset.action;
        if (action === 'times') {
          this.audio.resume();
          const opens = Boolean(this.timesList.hidden);
          if (opens) writeTimes(this.timesList, this.hill.runs, this.times, this.ride.gear);
          this.timesList.hidden = !opens;
          button.setAttribute('aria-expanded', String(opens));
          this.pauseEl.classList.toggle('is-times', opens);
        } else this.command(action as RideAction);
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

    this.timesList.addEventListener('click', (event) => {
      const run = (event.target as HTMLElement).closest<HTMLElement>('[data-top]')?.dataset.top;
      if (run) this.start({ runId: run });
    });

    this.root.querySelector<HTMLButtonElement>('[data-tuner-close]')?.addEventListener('click', () => {
      this.tunerPanel.hidden = true;
    });

    this.root.querySelector<HTMLButtonElement>('[data-tuner-open]')?.addEventListener('click', (event) => {
      event.stopPropagation();
      this.command('tuner');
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
    this.audio.setPaused(paused || !this.active);
    this.pauseEl.hidden = !paused || !!this.callbacks.onPause;
    this.pauseButton.setAttribute('aria-label', paused ? 'Resume game' : 'Pause game');
    this.pauseButton.title = paused ? 'Resume (Esc)' : 'Pause (Esc)';
    this.pauseButton.classList.toggle('is-paused', paused);
    if (paused) {
      this.controls.clear();
      this.jumpHeld = null;
      this.boosting = false;
      this.audio.setBoost(false);
      if (!silent && !this.callbacks.onPause) this.showToast('Paused');
    } else if (!silent) {
      this.picksUp = PICK_UP.from;
      this.showToast('Resumed');
    }
    this.callbacks.onPause?.(paused ? {
      altitude: Math.round(this.ride.y),
      drop: Math.round(Math.max(0, this.maxDrop)),
      times: timesRows(this.hill.runs, this.times).map(({ run, board, skis }) => ({
        id: run.id, name: run.displayName,
        board: board === null ? null : formatTimer(board),
        skis: skis === null ? null : formatTimer(skis),
      })),
    } : null);
  }

  private readonly onRootGesture = (): void => {
    this.audio.resume();
  };

  private readonly onRootClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target && target.closest('button, input, select, label, a')) return;
    this.canvas.focus?.();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;
    if (this.stage.waiting) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.code === 'KeyM' || event.code === 'Escape') this.callbacks.onOpenMap();
      return;
    }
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
      if (this.replayMode && !this.photo && this.replayKey(event.code)) return;
      this.controls.keyDown(event.code);
      return;
    }
    if (this.photo) {
      if (event.code === 'Space' || event.code === 'Enter') void this.takePicture();
      else if (event.code === 'KeyO' || event.code === 'Escape') this.togglePhoto();
      else if (event.code === 'KeyI') this.toggleLamp();
      else this.controls.keyDown(event.code);
      return;
    }
    if (this.replayMode && this.replayKey(event.code)) return;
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
      case 'KeyO':
        this.togglePhoto();
        break;
      case 'KeyI':
        this.toggleLamp();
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
        else if (this.replayMode) this.exitReplay();
        else this.setPaused(!this.paused);
        break;
      default:
        break;
    }
    this.controls.keyDown(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.controls.keyUp(event.code);
    if (event.code === 'Space') this.releaseJump();
  };

  private readonly onWindowBlur = (): void => {
    this.controls.clear();
    this.jumpHeld = null;
    // Looking elsewhere: a ride under way waits, and is quiet.
    if (this.active && this.started && !this.replayMode && !this.photo) this.setPaused(true, true);
    this.audio.setAway(true);
  };

  private readonly onWindowFocus = (): void => {
    this.audio.setAway(false);
  };

  cycleCamera(): void {
    const cameras = this.replayMode ? REPLAY_CAMERAS : CAMERAS;
    this.setCamera(cameras[(cameras.indexOf(this.cameraMode) + 1) % cameras.length]);
    // Nothing else moves the camera while the ride is held.
    if (this.paused) this.snapCamera();
    this.showToast(CAMERA_NAMES[this.cameraMode]);
  }

  private setCamera(camera: CameraMode): void {
    const within = camera === 'first-person';
    // Into the rider's head, or out of it, at once: nothing in between is worth seeing.
    const crosses = within !== (this.cameraMode === 'first-person');
    this.cameraMode = camera;
    if (camera !== 'beside') this.shotLens = null;
    this.hudCamera.textContent = CAMERA_NAMES[camera];
    this.stage.showRider(true, within);
    this.goggles.clear();
    this.head = null;
    if (!crosses) return;
    this.lens = this.lensNow;
    this.updateSkierTransform(0);
    this.snapCamera();
  }

  // ---- headlamp ----

  /** On by itself once it is dark, unless the player has said. */
  private get lampOn(): boolean {
    return this.lampSet ?? this.conditions.sun.elevationDegrees < RIDE_LAMP.onBelowDegrees;
  }

  private toggleLamp(): void {
    this.lampSet = !this.lampOn;
    this.photoMoved = true;
    this.showLampState();
    this.showToast(this.lampOn ? 'Headlamp on' : 'Headlamp off');
  }

  private showLampState(): void {
    this.lampLabel.textContent = this.lampOn ? 'On' : 'Off';
  }

  /** Where the lamp on the rider's head is and what it points at: the snow ahead, into the turn, down to a landing. */
  private lamp(dt: number): RideViewpoint['lamp'] {
    if (!this.lampOn) return undefined;
    const { ride } = this;
    const { slopeX, slopeZ } = this.ground.slopeAt(ride.pos.x, ride.pos.z);
    const facing = ride.heading + (this.replayMoment?.turned ?? ride.turned);
    const climb = Math.atan(slopeX * Math.sin(facing) + slopeZ * Math.cos(facing));
    const flying = !ride.grounded && !ride.rail && !this.onLift;
    const yaw = facing - this.lean * 0.3;
    const pitch = clamp(climb, -0.7, 0.4) - (flying ? 0.35 : 0.12);
    const t = dt > 0 ? ease(9, dt) : 1;
    this.lampAim.yaw += Math.atan2(Math.sin(yaw - this.lampAim.yaw), Math.cos(yaw - this.lampAim.yaw)) * t;
    this.lampAim.pitch += (pitch - this.lampAim.pitch) * t;
    const high = this.lying || ride.down > 0 ? 0.45 : 1.62 - 0.5 * this.tuckAmount;
    const ahead = 0.22 + 0.5 * this.tuckAmount;
    const [sin, cos] = [Math.sin(this.lampAim.yaw), Math.cos(this.lampAim.yaw)];
    const level = Math.cos(this.lampAim.pitch);
    return {
      at: { x: ride.pos.x + sin * ahead, y: ride.y + high, z: ride.pos.z + cos * ahead },
      toward: { x: sin * level, y: Math.sin(this.lampAim.pitch), z: cos * level },
    };
  }

  // ---- photo ----

  private togglePhoto(): void {
    if (this.photo) {
      this.leavePhoto();
      return;
    }
    this.setPaused(false, true);
    this.controls.clear();
    this.jumpHeld = null;
    this.audio.setBoost(false);
    this.audio.setMotion();
    this.finishCard.hide();
    this.photo = new PhotoCamera({ x: this.ride.pos.x, y: this.ride.y, z: this.ride.pos.z }, this.seen.eye, this.lens);
    this.photoMoved = true;
    this.stage.showRider(true);
    this.photoBar.open(this.photo);
    this.gogglesPane.paint([], 1);
    this.root.classList.add('is-photo');
  }

  private leavePhoto(): void {
    if (!this.photo) return;
    this.photo = null;
    this.photoBar.close();
    this.root.classList.remove('is-photo');
    this.controls.clear();
    Object.assign(this.controls.look, { yaw: 0, pitch: 0 });
    this.stage.showRider(true, this.cameraMode === 'first-person');
    this.picksUp = this.replayMode ? 1 : PICK_UP.from;
  }

  private movePhoto(dt: number): void {
    const { photo, controls } = this;
    if (!photo) return;
    const key = (...codes: string[]) => (controls.has(...codes) ? 1 : 0);
    const step = dt * (controls.has('ShiftLeft', 'ShiftRight') ? 16 : 4);
    const right = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft');
    const forward = key('KeyW', 'ArrowUp') - key('KeyS', 'ArrowDown');
    const up = key('KeyE') - key('KeyQ');
    if (!right && !forward && !up) return;
    photo.move(right * step, forward * step, up * step);
    this.photoMoved = true;
  }

  /** Saves what the camera sees, as large as the picture can be drawn. */
  private async takePicture(): Promise<void> {
    const { width, height } = this.container.getBoundingClientRect();
    const fine = Math.max(this.pixelRatio, Math.min(this.quality.mobile ? 2 : 4, PICTURE_WIDE_PX / Math.max(1, width)));
    this.stage.resize(Math.round(width), Math.round(height), fine);
    this.drawPhoto();
    const { canvas } = this.stage;
    // Read in the same breath as it is drawn: the canvas is wiped once this turn ends.
    const credit = `${this.hill.meta.name} · © OpenStreetMap contributors · ${groundCredits(this.hill)}`;
    const picture = canvas ? pictureOf(canvas, credit) : Promise.resolve(null);
    this.resize();
    this.photoMoved = true;
    const blob = await picture.catch(() => null);
    if (!blob) {
      this.showToast('A picture cannot be saved here');
      return;
    }
    const at = new Date();
    const two = (n: number) => String(n).padStart(2, '0');
    const name = `${this.hill.meta.id}-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.png`;
    if (this.callbacks.onPicture) {
      this.callbacks.onPicture(blob, name);
      return;
    }
    saveFile(blob, name);
    this.showToast('Picture saved');
  }

  private drawPhoto(): void {
    if (!this.photo) return;
    const { eye, target } = this.photo.view((x, z) => this.snowAt({ x, y: 0, z }));
    this.stage.draw({
      eye,
      target,
      rider: { x: this.ride.pos.x, y: this.ride.y, z: this.ride.pos.z },
      riderInView: true,
      fovDegrees: this.photo.fovDegrees,
      clock: this.replayMoment?.clock ?? this.clock,
      seat: this.replayMoment ? this.replayMoment.seat : this.liftSeat,
      lamp: this.lamp(0),
    });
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

  private setWindSound(enabled: boolean): void {
    this.audio.setWind(enabled);
    this.windButton.setAttribute('aria-pressed', String(enabled));
    this.windButton.textContent = enabled ? 'Wind · Dynamic' : 'Wind · Off';
  }

  private toggleMute(): void {
    this.audio.resume();
    const muted = this.audio.toggleMuted();
    this.soundLabel.textContent = muted ? 'Muted' : 'Sound';
    this.showToast(muted ? 'Sound off' : 'Sound on');
  }

  private showToast(message: string): void {
    this.toast.textContent = message;
    this.toast.classList.toggle('is-flight', this.abilities.wing.active > 0);
    this.toast.classList.add('is-visible');
    window.clearTimeout(this.toastTimeout);
    this.toastTimeout = window.setTimeout(() => this.toast.classList.remove('is-visible'), 1500);
  }

  // ---- Ride School ----

  private showSchoolIfNeeded(): void {
    if (this.schoolDone || this.autopilot) {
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
    const segments = this.root.querySelectorAll<HTMLElement>('.school-progress-bar i');
    segments.forEach((segment, index) => {
      segment.classList.toggle('is-done', index < done);
      segment.classList.toggle('is-active', index === done && done < 3);
    });
    const content = schoolTip(this.schoolSteps, this.stood);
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
    this.takeOver();
    if (this.lying) this.toggleLieDown(false);
    const slot = this.abilities[key];
    const config = ABILITY_CONFIG[key];
    if (key === 'wing' && slot.active > 0) {
      slot.active = 0;
      this.updateAbilityHud();
      this.showToast('Wing folded');
      return;
    }
    if (slot.cooldown > 0) {
      this.showToast(`${config.name} recharging (${Math.ceil(slot.cooldown)}s)`);
      return;
    }
    slot.active = config.duration;
    slot.cooldown = config.cooldown;
    slot.duration = config.duration;
    slot.cooldownTotal = config.cooldown;
    this.audio.resume();
    this.audio.whoosh();
    if (key === 'wing') {
      this.abilities.suit.active = 0;
      this.jumpHeld = null;
      this.ride.launchWing();
      this.showToast(this.touch ? 'Push up to dive · Pull down to flare' : 'W dive · S flare · G fold');
    } else if (key === 'suit') {
      this.abilities.wing.active = 0;
      this.showToast('Wingsuit · W dive · S flare');
    } else {
      this.ride.speed = Math.min(MAX_SPEED, this.ride.speed + 5.5);
      this.showToast('Energy drink — speed burst and boost refill');
    }
    this.updateAbilityHud();
  }

  private updateAbilities(dt: number): void {
    for (const key of ABILITY_KEYS) {
      const slot = this.abilities[key];
      if (key === 'wing' && slot.active > 0) continue;
      if (slot.cooldown > 0) slot.cooldown = Math.max(0, slot.cooldown - dt);
      if (slot.active > 0) slot.active = Math.max(0, slot.active - dt);
    }
  }

  private jumpDown(): void {
    if (this.paused) return;
    if (this.replayMode) {
      return;
    }
    if (!this.onLift) this.takeOver();
    if (this.lying) this.toggleLieDown(false);
    else if (this.onLift) {
      if (!this.onLift.aloft(this.clock)) this.dismountLift();
    } else if (this.jumpHeld === null && !this.ride.pushingOff && (this.ride.grounded || this.ride.rail) && this.ride.down === 0) {
      this.jumpHeld = 0;
    }
  }

  private showCharge(): void {
    const charge = jumpCharge(this.jumpHeld ?? 0);
    if (this.shownCharge === charge) return;
    this.shownCharge = charge;
    this.chargeRing.hidden = !charge || this.touch;
    this.chargeRing.setAttribute('aria-valuenow', String(Math.round(charge * 100)));
    this.chargeRing.style.setProperty('--charge', String(charge));
    if (charge) this.jumpButton.style.setProperty('--charge', String(charge));
    else this.jumpButton.style.removeProperty('--charge');
  }

  private releaseJump(): void {
    if (this.jumpHeld === null) return;
    const charge = jumpCharge(this.jumpHeld);
    this.jumpHeld = null;
    const { ride } = this;
    if (this.replayMode || this.lying || this.onLift || ride.down > 0 || (!ride.grounded && !ride.rail)) return;
    if (!ride.pushOff(charge)) return;
    this.markSchoolStep('jump');
    this.audio.jump(charge);
    this.showToast(charge > 0.8 ? 'Big air!' : 'Jump');
  }

  /** Says what just happened, with a sound and any points. */
  private onRideEvent(event: RideEvent): void {
    switch (event.type) {
      case 'land': {
        this.abilities.wing.active = 0;
        this.felt = { ...this.felt, impact: event.impact, touchdown: event, landed: 0 };
        this.audio.land(event);
        if (event.airTime > 0.3) this.thrown.land(event.impact, this.throwing());
        this.splash(event.impact);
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
        if (this.ride.gear === 'skis') this.audio.pole();
        else this.audio.push();
        break;
      case 'pole':
        this.felt = { ...this.felt, pole: event.side, poled: 0 };
        this.audio.pole();
        this.thrown.pole(event.side, this.throwing());
        break;
      case 'brush':
        this.felt = { ...this.felt, brush: event.side, brushDepth: event.hard, brushed: 0 };
        this.audio.brush(event.side, event.hard, this.ride.speed);
        this.thrown.bough(event.side, event.hard, this.throwing());
        this.inTheFace(0.35 * event.hard);
        this.shakeOff(BOUGHS_M, this.ride.y + BRUSHED_M, 0.35 + 0.55 * event.hard);
        break;
      case 'bump':
      case 'fall':
        if (event.type === 'fall') this.inTheFace(1);
        if (event.tree) {
          this.shakeOff(HIT_REACH_M, Infinity, HIT_BARES * clamp(0.3 + event.tree.impact / 9, 0, 1));
          this.felt = { ...this.felt, tree: event.tree };
          this.audio.trunk(event.tree);
        } else if (event.type === 'fall' && event.touchdown) {
          this.felt = { ...this.felt, touchdown: event.touchdown };
          this.audio.land(event.touchdown);
        } else this.audio.crash();
        if (event.type === 'fall') {
          this.abilities.wing.active = 0;
          this.jumpHeld = null;
          this.thrown.land(7, this.throwing());
          this.showToast(FALL_TEXT[event.cause]);
        } else this.showToast(BUMP_TEXT[event.cause]);
        break;
      default:
        break;
    }
  }

  /** The tree the rider is at loses the snow it holds up to `topY`, for good. */
  private shakeOff(withinM: number, topY: number, share: number): void {
    const { pos } = this.ride;
    const tree = this.ground.treeAt(pos.x, pos.z, withinM, this.ride.y);
    if (!tree || tree.bare) return;
    const top = this.ground.heightAt(tree.x, tree.z) + tree.heightM;
    this.bare.shake({ x: tree.x, z: tree.z, crownM: tree.crownM ?? tree.reach, topY: Math.min(topY, top + 1), share }, this.clock);
  }

  /** Tells the picture which trees near by stand bare, when that has changed. */
  private showBare(dt: number): void {
    this.bareWait -= dt;
    if (this.bareWait > 0) return;
    this.bareWait = 0.2;
    const { pos } = this.ride;
    const crowns = this.bare.changed(pos.x, pos.z, this.replayMoment?.clock ?? this.clock);
    if (crowns) this.stage.setBare?.(crowns);
  }

  /** Snow on the goggles, `hard` 0 to 1: nobody else sees it. */
  private inTheFace(hard: number): void {
    if (this.cameraMode === 'first-person' && !this.photo && hard > 0.02) this.goggles.hit(Math.min(1, hard));
  }

  /** Snow thrown up by a landing, and the ears full of it when it is deep. */
  private splash(impact: number): void {
    const powder = 1 - this.surface.groomed;
    const hard = clamp((impact - SPLASH_MPS) / 6, 0, 1);
    this.inTheFace(hard * (0.35 + 0.65 * powder));
    this.audio.muffle(hard * clamp((powder - 0.3) / 0.5, 0, 1));
  }

  private scoreTrick(name: string, points: number): void {
    this.score += points;
    this.showToast(`${name}! +${points}`);
  }

  /** The lift button: on when the rider could step onto one, or is riding one. */
  private updateLiftButton(): void {
    const { onLift } = this;
    const near =
      !onLift && !this.lying && this.ride.speed < 4 &&
      this.hill.lifts.some(({ local }) => Math.hypot(local[0].x - this.ride.pos.x, local[0].z - this.ride.pos.z) < LIFT_NEAR_M);
    this.liftButton.hidden = this.replayMode || (!near && !onLift);
    const text = !onLift ? 'Ride the lift' : onLift.waiting(this.clock) ? 'Step out' : onLift.aloft(this.clock) ? 'Skip to the top' : 'Get off the lift';
    const button = this.touch ? text : `<kbd>L</kbd>${text}`;
    if (this.liftButton.innerHTML !== button) this.liftButton.innerHTML = button;
  }

  /** Steps up to the nearest lift; on one, gets off it, or from the air skips to the top. */
  private toggleLift(): void {
    if (this.replayMode) return;
    if (this.onLift) {
      this.dismountLift();
      return;
    }
    this.takeOver();
    if (this.lying) this.toggleLieDown(false);
    let best = { index: -1, away: LIFT_REACH_M };
    this.hill.lifts.forEach((lift) => {
      const away = distanceToLine(this.ride.pos, lift.local);
      const index = this.lifts.findIndex((line) => line.id === lift.id);
      if (index >= 0 && away < best.away) best = { index, away };
    });
    if (best.index < 0) {
      this.showToast('No lift nearby');
      return;
    }
    this.boardLift(best.index);
  }

  /** Has the rider wait for the next chair, cabin or bar of a lift. */
  private boardLift(index: number): void {
    const lift = new LiftRide(this.lifts[index], index, this.ground, this.clock);
    this.onLift = lift;
    this.ride.place(this.ride.pos.x, this.ride.pos.z, this.ride.heading);
    this.boosting = false;
    this.jumpHeld = null;
    this.pace = 1;
    this.runClock.stop();
    for (const key of ABILITY_KEYS) this.abilities[key].active = 0;
    this.currentRun = lift.name;
    this.audio.resume();
    this.showToast(lift.minutes >= 0.75 ? `${lift.name}: ${Math.round(lift.minutes)} min to the top` : `On ${lift.name}`);
    this.updateLiftRide(0);
    this.updateLiftButton();
    this.updateSkierTransform(0);
    this.snapCamera();
  }

  private updateLiftRide(dt: number): void {
    const { onLift, ride } = this;
    if (!onLift) return;
    const place = onLift.at(this.clock);
    this.liftSeat = place.seat;
    this.currentRun = onLift.name;
    ride.pos = { x: place.x, z: place.z };
    ride.y = place.y;
    ride.heading = place.heading;
    ride.speed = place.speed;
    if (!this.started) this.started = true;
    this.elapsed += dt;
    this.tuckAmount += (0 - this.tuckAmount) * ease(8, dt);
    this.lean += (0 - this.lean) * ease(8, dt);
    this.recordReplay();
    if (place.over) this.leaveLift(place.x, place.z, place.heading, true);
    else this.updateLiftButton();
  }

  /** Off the lift at the rider's own wish: at once where they stand, or from the air at the top. */
  private dismountLift(): void {
    const { onLift, ride } = this;
    if (!onLift) return;
    if (onLift.aloft(this.clock)) {
      const { x, z, heading } = onLift.exit;
      this.leaveLift(x, z, heading, true);
    } else this.leaveLift(ride.pos.x, ride.pos.z, ride.heading, false);
    this.snapCamera();
    this.updateSkierTransform(0);
    this.hudTimerAccum = 1;
    this.updateHud(0);
  }

  /** Puts the rider on the snow, with nothing left of the lift. */
  private leaveLift(x: number, z: number, heading: number, top: boolean): void {
    const lift = this.onLift;
    if (!lift) return;
    this.forgetLift();
    this.ride.place(x, z, heading);
    this.lastTrack = null;
    if (top) this.showToast(`${lift.name}: top`);
    if (top) this.autopilot?.leftLift();
    else this.takeOver();
    this.updateRunInfo(0);
  }

  private forgetLift(): void {
    this.onLift = null;
    this.liftSeat = undefined;
  }

  private toggleLieDown(force?: boolean): void {
    const next = force ?? !this.lying;
    if (next === this.lying) return;
    if (next && (this.onLift?.aloft(this.clock) || (!this.onLift && (!this.ride.grounded || this.ride.down > 0)))) {
      this.showToast(this.onLift ? 'Not up here' : 'Land first');
      return;
    }
    this.takeOver();
    if (next) {
      if (this.onLift) this.dismountLift();
      if (this.replayMode) this.exitReplay();
      this.lying = true;
      this.ride.place(this.ride.pos.x, this.ride.pos.z, this.ride.heading);
      this.boosting = false;
      this.jumpHeld = null;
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
      this.exitReplay();
      return;
    }
    if (this.recording.count < 24) {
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
    this.replayRate = 1;
    this.pace = 1;
    this.lying = false;
    this.boosting = false;
    this.jumpHeld = null;
    this.audio.setBoost(false);
    this.finishCard.hide();
    this.rideCamera = this.cameraMode;
    this.setCamera('beside');
    this.replayBar.element.hidden = false;
    this.root.classList.add('is-replaying');
    this.replayPlaying = true;
    this.seekReplay(Math.max(this.recording.start, this.recording.end - REPLAY_OPENS_S));
  }

  private exitReplay(): void {
    if (!this.replayMode) return;
    this.leavePhoto();
    this.replayMode = false;
    this.replayBar.element.hidden = true;
    this.root.classList.remove('is-replaying');
    this.setCamera(this.rideCamera);
    if (this.preReplay) {
      this.show(this.preReplay.moment);
      this.boost = this.preReplay.boost;
      this.maxDrop = this.preReplay.maxDrop;
      this.elapsed = this.preReplay.elapsed;
    }
    this.preReplay = null;
    this.replayMoment = null;
    this.lastTrack = null;
    this.stage.clearSnow();
    this.goggles.clear();
    this.bareWait = 0;
    this.picksUp = PICK_UP.from;
    this.updateSkierTransform(0);
    this.snapCamera();
    this.updateHud(0);
  }

  /** Plays or holds the replay; from the start again at its end. */
  private playReplay(): void {
    const atEnd = this.replayClock >= this.recording.end - 0.01;
    this.replayPlaying = !this.replayPlaying;
    if (this.replayPlaying && atEnd) this.seekReplay(this.recording.start);
  }

  private setReplayRate(rate: number): void {
    this.replayRate = rate;
    this.replayPlaying = true;
  }

  /** The replay's own keys; false for one that is not. */
  private replayKey(code: string): boolean {
    const rates: readonly number[] = REPLAY_RATES;
    const faster = (by: number) => this.setReplayRate(rates[clamp(rates.indexOf(this.replayRate) + by, 0, rates.length - 1)]);
    if (code === 'Space') this.playReplay();
    else if (code === 'ArrowLeft') this.seekReplay(this.replayClock - REPLAY_STEP_S);
    else if (code === 'ArrowRight') this.seekReplay(this.replayClock + REPLAY_STEP_S);
    else if (code === 'ArrowUp') faster(1);
    else if (code === 'ArrowDown') faster(-1);
    else return false;
    return true;
  }

  /** Moves the replay to another time: the rider is there at once, with no snow in the air or marks from before. */
  private seekReplay(clock: number): void {
    this.replayClock = clamp(clock, this.recording.start, this.recording.end);
    const moment = this.recording.at(this.replayClock);
    if (!moment) return;
    this.replayMoment = moment;
    this.show(moment);
    this.lastTrack = null;
    this.stage.clearSnow();
    this.stage.clearTracks();
    this.goggles.clear();
    this.bareWait = 0;
    this.surface = this.ground.surfaceAt(moment.x, moment.z);
    this.updateSkierTransform(0);
    this.snapCamera();
    this.updateCamera(1);
    this.hudTimerAccum = 1;
  }

  private recordReplay(): void {
    if (!this.replayMode) this.recording.add(this.clock, () => this.moment());
  }

  private moment(): Moment {
    const { ride } = this;
    return {
      clock: this.clock,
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
      pitch: ride.pitch,
      suit: this.abilities.suit.active > 0 && !this.onLift,
      windup: jumpCharge(this.jumpHeld ?? 0),
      bite: ride.bite,
      deep: ride.deep,
      weight: ride.load,
      onRail: ride.rail !== null,
      seat: this.liftSeat,
      felt: this.felt,
    };
  }

  /** Moves on what the body feels by `dt` seconds. */
  private feel(dt: number): void {
    const { ride, felt } = this;
    const aloft = !ride.grounded && !ride.rail && !this.onLift;
    this.felt = {
      ...felt,
      airTime: aloft ? felt.airTime + dt : 0,
      airLeft: aloft ? this.airLeft() : 0,
      landed: felt.landed + dt,
      poled: felt.poled + dt,
      brushed: felt.brushed + dt,
    };
  }

  /** Puts the rider back as they were at a moment. */
  private show(m: Moment): void {
    const { ride } = this;
    ride.pos = { x: m.x, z: m.z };
    Object.assign(ride, {
      y: m.y, vx: m.vx, vy: m.vy, vz: m.vz, heading: m.heading, spin: m.turned, pivot: 0, slide: m.slide,
      plough: m.plough, push: m.push, down: m.down, bite: m.bite, deep: m.deep, load: m.weight, pitch: m.pitch,
      grounded: m.grounded, backwards: m.backwards, grabbing: m.grabbing,
      rail: null,
    });
    this.lean = m.lean;
    this.tuckAmount = m.tuck;
    this.felt = m.felt;
  }

  private updateReplay(dt: number): void {
    const was = this.replayMoment;
    const step = this.replayPlaying ? dt * this.replayRate : 0;
    if (step > 0) {
      this.replayClock = Math.min(this.recording.end, this.replayClock + step);
      if (this.replayClock >= this.recording.end) this.replayPlaying = false;
    }
    const moment = this.recording.at(this.replayClock);
    if (!moment) {
      this.exitReplay();
      return;
    }
    this.replayMoment = moment;
    this.show(moment);
    this.currentRun = 'Replay';
    this.surface = this.ground.surfaceAt(moment.x, moment.z);
    if (step > 0) {
      this.updateAir(step);
      this.updateSpray(step);
      if (was) this.relive(was.felt, moment.felt);
      if (was && was.down <= 0 && moment.down > 0) this.inTheFace(1);
      this.breathe(step);
      // In slow motion the snow is heard as if from slower.
      this.hear(step);
    } else this.audio.setMotion();
    // Held still, the figure keeps the pose it has come to.
    this.updateSkierTransform(Math.max(step, 1e-5));
    this.updateCamera(dt);
    this.updateHud(dt);
  }

  /** What the body felt between two moments of a replay, thrown up and heard again. */
  private relive(was: Felt, now: Felt): void {
    if (now.tree && now.tree !== was.tree) this.audio.trunk(now.tree);
    if (now.touchdown && now.touchdown !== was.touchdown) this.audio.land(now.touchdown);
    if (now.landed < was.landed && now.impact > 0) {
      this.thrown.land(now.impact, this.throwing());
      this.splash(now.impact);
    }
    if (now.poled < was.poled) {
      this.audio.pole();
      this.thrown.pole(now.pole, this.throwing());
    }
    if (now.brushed < was.brushed) {
      this.audio.brush(now.brush, now.brushDepth ?? 0.6, this.ride.speed);
      this.thrown.bough(now.brush, now.brushDepth ?? 0.6, this.throwing());
      this.inTheFace(0.35 * (now.brushDepth ?? 0.6));
    }
  }

  private toggleClip(): void {
    if (this.clipRecording) {
      this.stopClip();
      return;
    }
    const canvas = this.stage.canvas as (HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }) | null;
    if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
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
        saveFile(blob, `${this.hill.meta.id}-clip-${Date.now()}.webm`);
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

  // ---- physics & camera ----

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    if (this.stage.waiting) {
      this.quality.reset();
      // Send the view even before the worker has answered. Never spend a run,
      // replay time or controls behind the loading screen.
      this.draw();
      this.rafId = requestAnimationFrame(this.tick);
      return;
    }
    // Resizing clears the canvas. Do it before drawing so a change never presents a blank frame.
    this.watchFrameRate(now);
    this.picksUp = Math.min(1, this.picksUp + (dt * (1 - PICK_UP.from)) / PICK_UP.seconds);
    if (this.photo) {
      this.movePhoto(dt);
      // Drawn again only when something has changed: an engine left alone finishes its picture finer.
      if (this.photoMoved) this.drawPhoto();
      this.photoMoved = false;
    } else {
      this.update(dt * this.pace * this.picksUp);
      this.draw(dt);
    }
    this.showCharge();
    if (this.callbacks.onControls && now >= this.nextControls) {
      this.nextControls = now + 100;
      this.publishControls();
    }
    this.rafId = requestAnimationFrame(this.tick);
  };

  private draw(dt = 0): void {
    this.aimCamera(dt);
    this.gogglesPane.paint(this.goggles.flecks, daylightIn(this.conditions));
    this.stage.draw({
      eye: this.seen.eye,
      target: this.seen.target,
      rider: { x: this.ride.pos.x, y: this.ride.y, z: this.ride.pos.z },
      riderInView: this.cameraMode !== 'first-person',
      ...(this.head && { rollDegrees: this.head.rollDegrees, nearM: HEAD_NEAR_M }),
      fovDegrees: this.lens,
      clock: this.replayMoment?.clock ?? this.clock,
      seat: this.replayMoment ? this.replayMoment.seat : this.liftSeat,
      lamp: this.lamp(dt),
    });
  }

  private watchFrameRate(now: number): void {
    // A worker draws on its own clock. Only sample frames that actually draw our canvas.
    if (this.paused || this.photo || this.clipRecording || this.stage.canvas !== this.canvas || document.visibilityState !== 'visible') {
      this.quality.reset();
      return;
    }
    if (!this.quality.sample(now)) return;
    if (this.quality.detail) {
      this.resize();
    } else if (this.pixelRatio > 1) {
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.35);
      this.resize();
    } else {
      this.stage.lighten();
    }
  }

  private update(dt: number): void {
    if (this.paused) {
      this.audio.setMotion();
      this.audio.setBoost(false);
      return;
    }
    if (this.replayMode) {
      this.updateReplay(dt);
      return;
    }
    this.updateAir(dt);
    this.clock += dt;
    this.updateAbilities(dt);

    if (this.lying) {
      if (this.controls.wantsToMove) {
        this.toggleLieDown(false);
      }
      this.audio.setBoost(false);
      this.audio.setMotion({ weatherWind: this.wind, forest: this.forest });
      this.breathe(dt);
      this.recordReplay();
      this.updateSkierTransform(dt);
      this.updateCamera(dt);
      this.updateHud(dt);
      return;
    }

    if (this.onLift) {
      this.updateLiftRide(dt);
      this.audio.setBoost(false);
      // Only a bar tows the rider over the snow; the rest is the wind going by.
      this.audio.setMotion({ run: true, speed: this.ride.speed, contact: this.liftSeat?.kind === 'tow', weatherWind: this.wind });
      this.breathe(dt);
      this.updateSkierTransform(dt);
      this.updateCamera(dt);
      this.updateHud(dt);
      return;
    }

    const { ride } = this;
    let input = this.controls.read();
    if (this.autopilot) {
      if (this.controls.wantsToMove || input.boost || input.grab) this.takeOver();
      else {
        input = this.piloted(dt) ?? { steer: 0, tuck: false, brake: false, boost: false, grab: false };
        // It has stepped onto a lift: the next picture is the lift's.
        if (this.onLift) return;
      }
    }
    const own = this.autopilot === null;
    if (own && this.started && !this.abilities.wing.active) {
      if (input.steer !== 0) this.markSchoolStep('steer');
      if (input.tuck) this.markSchoolStep('tuck');
    }
    if (own && !this.schoolDone) {
      const tip = schoolTip(this.schoolSteps, this.stood);
      this.stood = stoodFor(this.stood, dt, ride.speed, ride.grounded && ride.down === 0 && !input.brake);
      if (schoolTip(this.schoolSteps, this.stood) !== tip) this.updateSchoolUi();
    }

    // Boost meter (the energy drink keeps it topped up).
    const drinkActive = this.abilities.drink.active > 0;
    this.boosting = input.boost && ride.grounded && ride.down === 0 && !input.brake && (this.boost > 0.02 || drinkActive);
    if (drinkActive) this.boost = Math.min(1, this.boost + dt / 1.5);
    else if (this.boosting) this.boost = Math.max(0, this.boost - dt / 2.8);
    else this.boost = Math.min(1, this.boost + dt / 9);
    this.audio.setBoost(this.boosting);

    if (this.jumpHeld !== null) {
      if (ride.grounded || ride.rail) {
        this.jumpHeld += dt;
        if (this.jumpHeld >= 0.1 && ride.atLip) this.releaseJump();
      } else {
        // A takeoff without a release must not wind up another jump on landing.
        this.jumpHeld = null;
      }
    }

    const extras = { wing: this.abilities.wing.active > 0, suit: this.abilities.suit.active > 0 };
    for (const event of ride.step(dt, { ...input, boost: this.boosting }, extras)) this.onRideEvent(event);
    this.surface = this.ground.surfaceAt(ride.pos.x, ride.pos.z);
    // A run is timed for whoever rides it.
    if (own)
      for (const finish of this.runClock.step(dt, ride.pos, ride.speed, ride.gear, this.fair)) this.finishCard.show(finish);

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
    const tucking = input.tuck && this.jumpHeld === null && !ride.pushingOff && ride.down === 0;
    this.tuckAmount += ((tucking ? 1 : 0) - this.tuckAmount) * ease(8, dt);
    const flying = !ride.grounded && (extras.wing || extras.suit);
    this.lean += (ride.edge * (flying ? 1 : clamp(ride.speed / 14, 0, 1)) - this.lean) * ease(flying ? 18 : 9, dt);

    this.easeTime(dt, extras.wing || extras.suit);
    this.hear(dt);
    this.breathe(dt);
    this.recordReplay();
    this.updateSkierTransform(dt);
    this.updateSpray(dt);
    this.updateCamera(dt);
    this.updateHud(dt);
  }

  private updateRunInfo(_dt: number): void {
    this.updateLiftButton();
    if (this.onLift && !this.replayMode) {
      this.currentRun = this.onLift.name;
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
      // Several runs can share their first point. Keep the rider's choice on a tie.
      if (d < nearest.distance || (d === nearest.distance && run.displayName === this.spawn.label)) {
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
    if (!this.replayMoment) this.feel(dt);
    const m = this.replayMoment ?? this.moment();
    let { slopeX, slopeZ } = this.ground.slopeAt(m.x, m.z);
    if (ride.rail) {
      const tilt = m.vy / Math.max(0.5, ride.speed);
      slopeX = Math.sin(m.heading) * tilt;
      slopeZ = Math.cos(m.heading) * tilt;
    }
    const steep = Math.hypot(slopeX, 1, slopeZ);
    // Only the pose scales the lean with speed. The replay needs the full edge for the scrape.
    const telling = clamp(ride.speed / 14, 0, 1);
    const within = this.cameraMode === 'first-person';
    const pose: RiderPose = {
      ...m,
      ...m.felt,
      bite: m.bite * telling,
      deep: m.deep * telling,
      normal: { x: -slopeX / steep, y: 1 / steep, z: -slopeZ / steep },
      speed: ride.speed,
      climb: m.vy,
      spin: m.turned,
      fallen: m.down > 0,
      lying: this.lying,
      onLift: m.seat !== undefined,
      sunk: this.sink.step({
        powder: 1 - this.surface.groomed,
        speed: ride.speed,
        board: ride.gear === 'board',
        weight: m.weight,
        on: m.grounded && !m.onRail && m.seat === undefined,
        impact: m.felt.impact,
        landed: m.felt.landed,
      }, dt),
      fromHead: within,
    };
    this.stage.poseRider(pose, dt);
    this.head = within ? this.firstPerson.step(pose, dt, this.aspect) : null;
    this.pressTracks();
  }

  /** Marks the snow under the board or skis: a thin deep line on edge, a wide scrape when sideways. */
  private pressTracks(): void {
    this.stage.moveTracks(this.ride.pos.x, this.ride.pos.z);
    // On a large hill the run field follows the rider, a little of the next one built each frame.
    if (this.fields.follow(this.ride.pos.x, this.ride.pos.z)) this.stage.setField?.(this.fields.field);
    const here = { x: this.ride.pos.x, z: this.ride.pos.z, heading: this.ride.heading };
    const from = this.lastTrack;
    const { seat } = this.replayMoment ?? { seat: this.liftSeat };
    this.lastTrack = this.ride.grounded && (!seat || seat.kind === 'tow') ? here : null;
    if (!from || !this.lastTrack || Math.hypot(here.x - from.x, here.z - from.z) < 0.02) {
      if (from) this.lastTrack = from;
      return;
    }
    const { lean } = this;
    const { plough, down } = this.ride;
    const across = down > 0 ? 0.8 : Math.abs(this.ride.slide);
    const powder = this.surface.groomed < 0.5;
    const depth = (powder ? 78 : 34) + Math.abs(lean) * 46;
    const onBoard = this.ride.gear === 'board';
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
      this.stage.pressTrack(ax, az, bx, bz, halfWidth, depth * (1 - Math.min(0.45, Math.max(0, halfWidth - 0.15))));
    }
  }

  /** A best time is kept only under the ride's own physics. */
  private get fair(): boolean {
    const { gravityScale, dragScale, turnScale, boostStrength } = this.tuning;
    return [gravityScale, dragScale, turnScale, boostStrength].every((v) => Math.abs(v - 1) < 1e-6);
  }

  /** Eases time down through a jump that will last, and back at the landing. */
  private easeTime(dt: number, flying: boolean): void {
    const { ride } = this;
    const big = !ride.grounded && !ride.rail && !flying && this.airLeft() > (this.pace < 1 ? 0.12 : BIG_AIR.seconds);
    this.pace += ((big ? BIG_AIR.time : 1) - this.pace) * ease(big ? 5 : 9, dt);
    if (!big && this.pace > 0.995) this.pace = 1;
  }

  /** Seconds until the snow comes up to meet the rider, up to three. */
  private airLeft(): number {
    const { ride } = this;
    const g = 9.81 * this.tuning.gravityScale;
    for (let t = 0.1; t < 3; t += 0.1) {
      const y = ride.y + ride.vy * t - (g * t * t) / 2;
      if (y <= this.ground.heightAt(ride.pos.x + ride.vx * t, ride.pos.z + ride.vz * t)) return t;
    }
    return 3;
  }

  /** Tells the sound what the snow, the turn and the trees are doing. */
  private hear(dt: number): void {
    const { ride } = this;
    const turn = Math.atan2(Math.sin(this.headingWas - ride.heading), Math.cos(this.headingWas - ride.heading));
    this.headingWas = ride.heading;
    this.lateral += ((turn / Math.max(dt, 1e-3)) * ride.speed * (1 / 9.81) - this.lateral) * ease(12, dt);
    const tree = this.ground.treeAt(ride.pos.x, ride.pos.z, PASS_M, ride.grounded ? undefined : ride.y);
    const dx = tree ? tree.x - ride.pos.x : 0;
    const dz = tree ? tree.z - ride.pos.z : 0;
    const away = Math.hypot(dx, dz);
    this.forest += ((tree ? 1 - away / (PASS_M + 2) : 0) - this.forest) * ease(2, dt);
    // Heard once, as it draws level.
    if (tree && ride.speed > 7 && (this.passed?.x !== tree.x || this.passed.z !== tree.z) && dx * ride.vx + dz * ride.vz < 0) {
      this.passed = { x: tree.x, z: tree.z };
      // Inside the branches the ride already made a brush or impact sound.
      if (away > tree.reach + BOUGHS_M && away < PASS_M) {
        const side = Math.sign(-dx * Math.cos(ride.heading) + dz * Math.sin(ride.heading)) || 1;
        this.audio.pass(side, 1 - away / PASS_M, ride.speed);
        if (ride.speed > 12 && !tree.bare) this.thrown.bough(side, 0.35 * (1 - away / PASS_M), this.throwing(), Math.max(0.3, away - 1));
      }
    }
    const seat = this.replayMoment?.seat;
    const contact = ride.grounded && !ride.rail && !this.replayMoment?.onRail && (!seat || seat.kind === 'tow');
    const lateral = contact ? clamp(this.lateral, -2, 2) : 0;
    this.audio.setMotion({
      run: true,
      speed: Math.hypot(ride.vx, ride.vy, ride.vz),
      wind: Math.hypot(ride.vx - this.breeze.x, ride.vy, ride.vz - this.breeze.z),
      contact,
      airborne: !ride.grounded && !seat && !ride.rail && !this.replayMoment?.onRail,
      lat: lateral,
      skid: contact ? Math.max(ride.sideSlip, ride.plough * 0.6, ride.down > 0 ? 0.8 : 0) : 0,
      load: contact ? Math.hypot(ride.load, lateral) : 0,
      powder: 1 - this.surface.groomed,
      tuck: this.tuckAmount,
      lean: this.lean,
      edge: ride.bite * (0.8 + 0.15 * ride.deep),
      forest: this.forest,
      weatherWind: this.wind,
      ts: this.replayMode ? this.replayRate : this.pace,
    });
  }

  /** The rider as the snow knows them. */
  private throwing(): Throwing {
    const { ride } = this;
    const { x, z } = ride.pos;
    return {
      x, y: ride.y, z,
      heading: ride.heading, vx: ride.vx, vz: ride.vz, speed: ride.speed, bite: ride.bite, deep: ride.deep,
      across: ride.down > 0 ? 1 : Math.abs(ride.slide), plough: ride.plough, powder: 1 - this.surface.groomed,
      halfM: ride.gear === 'skis' ? 0.85 : 0.75,
    };
  }

  private updateSpray(dt: number): void {
    const { ride } = this;
    if (ride.grounded && !ride.rail) this.thrown.ride(dt, this.throwing());
    // Skidding hard in soft snow puts some of it back in the rider's own face.
    if (this.cameraMode !== 'first-person') return;
    const { powder, across, deep, bite, speed } = this.throwing();
    const spray = ride.grounded ? powder * clamp((speed - 6) / 12, 0, 1) * (across + 0.6 * deep * Math.abs(bite)) : 0;
    this.splashed += dt * 1.6 * spray;
    if (this.splashed < 1) return;
    this.splashed = 0;
    this.inTheFace(0.1);
  }

  /** The rider's breath, heard and seen; and what is on the goggles, melting. */
  private breathe(dt: number): void {
    const { ride } = this;
    const seat = this.replayMoment ? this.replayMoment.seat : this.liftSeat;
    this.goggles.step(dt, ride.speed);
    const breath = this.breathing.step(dt, {
      speed: ride.speed, weight: ride.load, bite: ride.bite, deep: ride.deep, tuck: this.tuckAmount, push: ride.push > 0,
      aloft: !ride.grounded && !ride.rail && !seat && !this.replayMoment?.onRail,
      resting: seat !== undefined || this.lying,
    });
    if (!breath) return;
    const { head } = this;
    this.audio.breath(breath, head !== null);
    // Any faster and it is behind them before it shows; a cabin's walls would have it hang outside.
    if (breath.kind === 'in' || ride.speed > 7 || ride.down > 0 || seat?.kind === 'cabin') return;
    if (head) {
      const [dx, dz] = [head.eye.x - ride.pos.x, head.eye.z - ride.pos.z];
      const ahead = dx * Math.sin(ride.heading) + dz * Math.cos(ride.heading);
      this.thrown.breathe(breath.hard, this.throwing(), head.eye.y - ride.y - 0.2, ahead + 0.55);
    } else this.thrown.breathe(breath.hard, this.throwing(), this.lying ? 0.35 : seat?.kind === 'chair' ? 1.1 : 1.5);
  }

  /** The snow in the air goes on falling whatever the rider does, and clear cold air glitters by day. */
  private updateAir(dt: number): void {
    const breeze = (this.breeze = breezeAt(this.clock, this.conditions.weather));
    this.wind = windOf(this.conditions) * (0.8 + 0.75 * breeze.gust);
    this.shakeTrees(dt, breeze.gust);
    this.showBare(dt);
    if (this.glitters) this.thrown.glitter(dt, this.eye, this.ride.heading);
    const { pos, y } = this.ride;
    this.stage.stepSnow(dt, { eye: this.eye, to: { x: pos.x, y: y + 0.8, z: pos.z } }, breeze);
  }

  /** A gust lets the snow down off a tree here and there, ahead of the eye where it is seen. */
  private shakeTrees(dt: number, gust: number): void {
    this.shedWait -= dt * gust;
    if (this.shedWait > 0) return;
    this.shedWait = 0.25 + Math.random() * 0.6;
    const { heading, pos } = this.ride;
    const way = heading + (Math.random() - 0.5) * 1.7;
    const far = 7 + Math.random() * 26;
    const tree = this.ground.treeAt(pos.x + Math.sin(way) * far, pos.z + Math.cos(way) * far, 4);
    if (!tree || tree.bare) return;
    const y = this.ground.heightAt(tree.x, tree.z);
    this.thrown.shed({ ...tree, y }, Math.atan2(pos.x - tree.x, pos.z - tree.z));
    // Heading grows to the left.
    this.audio.shed(-Math.sin(Math.atan2(tree.x - pos.x, tree.z - pos.z) - heading), Math.hypot(tree.x - pos.x, tree.z - pos.z));
    if (!this.replayMode)
      this.bare.shake({ x: tree.x, z: tree.z, crownM: tree.crownM ?? tree.reach, topY: y + tree.heightM + 1, share: GUST_BARES }, this.clock);
  }

  /** On an upright phone the rider would fill the screen, so the camera stands further back. */
  private get standBack(): number {
    return 1 + Math.max(0, 1 - this.aspect) * 0.9;
  }

  private updateCamera(dt: number): void {
    const fx = Math.sin(this.ride.heading);
    const fz = Math.cos(this.ride.heading);
    const at: Point3 = { x: this.ride.pos.x, y: this.ride.y, z: this.ride.pos.z };
    const tool = this.cameraMode;
    const kind = (this.replayMoment ? this.replayMoment.seat : this.liftSeat)?.kind;
    const hung = kind === 'chair' || kind === 'cabin' ? kind : null;
    /** A place `along` the way the rider faces and `up` from their feet. */
    const place = (along: number, up: number, right = 0): Point3 => ({
      x: at.x + fx * along - fz * right,
      y: at.y + up,
      z: at.z + fz * along + fx * right,
    });

    if (tool === 'beside') {
      const shot = besideTheRun(this.recording, this.replayClock, {
        open: (x, z) => this.ground.treeAt(x, z, 1.2) === null,
        snowAt: (x, z) => this.snowAt({ x, y: 0, z }),
      });
      if (shot) {
        moveTowards(this.eye, shot.eye, 1);
        moveTowards(this.cameraTarget, shot.target, 1);
        this.shotLens = shot.fovDegrees;
      }
    } else if (tool === 'round') {
      const turn = this.replayClock * 0.3;
      const away = 6.5 * this.standBack;
      moveTowards(this.eye, { x: at.x + Math.sin(turn) * away, y: at.y + 2.2, z: at.z + Math.cos(turn) * away }, 1);
      moveTowards(this.cameraTarget, { x: at.x, y: at.y + 1, z: at.z }, 1);
    } else if (hung && tool !== 'first-person' && tool !== 'side' && tool !== 'front' && !this.controls.has('KeyV')) {
      // Beside what carries the rider, on the side away from the towers: from straight behind it would hide them.
      const [back, height, right] = tool === 'wide' ? [11, 4.2, 6] : tool === 'low' ? [3.4, 0.2, 2.6] : hung === 'cabin' ? [5.8, 2.5, 4.4] : [4, 2.4, 2.7];
      const near = this.standBack;
      moveTowards(this.eye, place(-back * near, height, right * near), ease(5, dt));
      moveTowards(this.cameraTarget, place(3.5, 0.7), ease(7, dt));
    } else if (tool === 'first-person') {
      this.lookFromHead();
    } else if (this.controls.has('KeyV') && !this.lying) {
      const back = tool === 'wide' ? 16 : 8;
      const height = tool === 'wide' ? 5.5 : 3.4;
      moveTowards(this.eye, place(back, height), ease(6, dt));
      moveTowards(this.cameraTarget, place(-6, 1.4), ease(8, dt));
    } else if (tool === 'wide') {
      const back = 10.5 + this.ride.speed * 0.1;
      const height = 5.6 + this.ride.speed * 0.04;
      moveTowards(this.eye, place(-back, height), ease(3.4, dt));
      moveTowards(this.cameraTarget, place(4.5, 1.2), ease(5, dt));
    } else if (tool === 'low') {
      moveTowards(this.eye, place(-2.6 * this.standBack, 0.5, 0.5), ease(8, dt));
      moveTowards(this.cameraTarget, place(5, 1), ease(9, dt));
    } else if (tool === 'side') {
      moveTowards(this.eye, place(0.4, 1.5, 5.6 * this.standBack), ease(6, dt));
      moveTowards(this.cameraTarget, place(0.4, 0.95), ease(10, dt));
    } else if (tool === 'front') {
      moveTowards(this.eye, place(6.4 * this.standBack, 1.9), ease(6, dt));
      moveTowards(this.cameraTarget, place(0, 1), ease(10, dt));
    } else {
      const wing = this.replayMoment ? this.replayMoment.wing : this.abilities.wing.active > 0;
      const back = (3.35 + (wing ? 3 : 0) + this.ride.speed * 0.045) * this.standBack;
      const height = (1.58 + (wing ? 1.25 : 0) + this.ride.speed * 0.02) * this.standBack;
      moveTowards(this.eye, place(-back, height), ease(4.6, dt));
      moveTowards(this.cameraTarget, place(4.5, wing ? 1.7 : 1.05), ease(6, dt));
    }
    this.keepCameraAboveSnow();
  }

  private keepCameraAboveSnow(): void {
    const { eye } = this;
    eye.y = Math.max(eye.y, this.snowAt(eye) + (this.cameraMode === 'first-person' ? 0.22 : this.cameraMode === 'low' ? 0.3 : 0.7));
  }

  private lookFromHead(): void {
    if (!this.head) return;
    moveTowards(this.eye, this.head.eye, 1);
    moveTowards(this.cameraTarget, this.head.target, 1);
  }

  /** The lens at rest: the rider's own eyes take in more, but for what there is to see from a chair. */
  private get lensNow(): number {
    const seat = this.replayMoment ? this.replayMoment.seat : this.liftSeat;
    return this.cameraMode === 'first-person' && (!seat || seat.kind === 'tow') ? headLens(this.aspect) : RIDE_LENS.verticalFovDegrees;
  }

  private snowAt({ x, z }: Point3): number {
    return this.hill.land.elevationAt(x, z) + shapedHeight(this.shapes, x, z);
  }

  /** Turns the camera by where the player is looking, and opens the lens with speed. */
  private aimCamera(dt: number): void {
    this.controls.easeLook(dt);
    const { yaw, pitch } = this.controls.look;
    const { eye, target } = this.seen;
    Object.assign(eye, this.eye);
    Object.assign(target, this.cameraTarget);
    if (yaw !== 0 || pitch !== 0) {
      // First person turns the head; every other view goes round the rider.
      const inside = this.cameraMode === 'first-person';
      const about = inside ? this.eye : { x: this.ride.pos.x, y: this.ride.y + 1, z: this.ride.pos.z };
      const turned = inside ? target : eye;
      const dx = turned.x - about.x;
      const dz = turned.z - about.z;
      const flat = Math.hypot(dx, dz);
      const far = Math.hypot(flat, turned.y - about.y);
      const up = clamp(Math.atan2(turned.y - about.y, flat) + (inside ? -pitch : pitch), -1.2, 1.3);
      const round = Math.atan2(dx, dz) + yaw;
      turned.x = about.x + Math.sin(round) * Math.cos(up) * far;
      turned.y = about.y + Math.sin(up) * far;
      turned.z = about.z + Math.cos(round) * Math.cos(up) * far;
      if (!inside) {
        const look = clamp((Math.abs(yaw) + Math.abs(pitch)) / 0.5, 0, 1);
        moveTowards(target, about, look);
        eye.y = Math.max(eye.y, this.snowAt(eye) + 0.3);
      }
    }
    const { degrees, from, to } = SPEED_LENS;
    const share = this.steadyLens ? 0 : clamp((this.ride.speed - from) / (to - from), 0, 1);
    if (this.shotLens !== null) this.lens = this.shotLens;
    else this.lens += (this.lensNow + degrees * share - this.lens) * ease(2.5, dt);
  }

  private snapCamera(): void {
    const fx = Math.sin(this.ride.heading);
    const fz = Math.cos(this.ride.heading);
    const { x, z } = this.ride.pos;
    const { y } = this.ride;
    const set = (p: Point3, along: number, up: number) => moveTowards(p, { x: x + fx * along, y: y + up, z: z + fz * along }, 1);
    if (this.cameraMode === 'first-person') {
      this.updateSkierTransform(0);
      this.lookFromHead();
    } else {
      const back = this.cameraMode === 'wide' ? 10.5 : 3.6 * this.standBack;
      const height = this.cameraMode === 'wide' ? 5.6 : 1.75 * this.standBack;
      set(this.eye, -back, height);
      set(this.cameraTarget, 4.5, 1.05);
    }
    this.keepCameraAboveSnow();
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
    this.showRunTime();
    this.hudAltitude.textContent = `${Math.round(this.ride.y)} m`;
    this.hudDrop.textContent = `${Math.round(Math.max(0, this.maxDrop))} m`;
    this.hudScore.textContent = String(this.score);
    this.hudScoreCard.hidden = this.score <= 0;
    const run = this.currentRun || this.nearestRunName || '—';
    this.hudRun.textContent = this.autopilot ? `Watching · ${run}` : run;
    this.hudRun.classList.toggle('is-off-piste', this.currentRun === 'Off-piste');
    this.updateAbilityHud();
    this.boostButton.style.setProperty('--boost', String(boostPct));
    this.grabButton.textContent = (this.ride.grounded && !this.ride.pushingOff) || this.onLift ? 'Switch' : 'Grab';

    this.minimapTimer -= 0.06;
    if (this.minimapTimer <= 0) {
      this.minimapTimer = 0.06;
      this.drawMinimap();
    }
  }

  /** The run's own clock under the ride's, with the gap to the best at the same place; and the replay's line. */
  private showRunTime(): void {
    if (this.replayMode) {
      const { start, end } = this.recording;
      this.replayBar.show({
        share: (this.replayClock - start) / Math.max(0.01, end - start),
        seconds: this.replayClock - start,
        total: end - start,
        playing: this.replayPlaying,
        rate: this.replayRate,
        camera: CAMERA_NAMES[this.cameraMode],
      });
      return;
    }
    const now = this.runClock.underWay(this.ride.gear);
    this.hudRunTime.hidden = now === null;
    if (!now) return;
    this.hudRunTime.textContent = now.gap === null ? `Run ${formatTimer(now.seconds)}` : `Run ${formatTimer(now.seconds)}  ${formatGap(now.gap)}`;
    this.hudRunTime.classList.toggle('is-ahead', now.gap !== null && now.gap < -0.05);
    this.hudRunTime.classList.toggle('is-behind', now.gap !== null && now.gap > 0.05);
  }

  private updateAbilityHud(): void {
    this.schoolEl.hidden = this.schoolDone || this.autopilot !== null || this.abilities.wing.active > 0;
    for (const key of ABILITY_KEYS) {
      const el = this.abilityEls[key];
      const slot = this.abilities[key];
      let state = 'Ready';
      let progress = 1;
      let active = false;
      let cooling = false;
      if (key === 'wing' && slot.active > 0) {
        active = true;
        const { pitch, edge } = this.ride;
        state = pitch > 0.3 ? 'Flare' : pitch < -0.3 ? 'Dive' : Math.abs(edge) > 0.3 ? 'Bank' : 'Glide';
      } else if (slot.active > 0) {
        state = `${slot.active.toFixed(1)}s`;
        progress = slot.active / Math.max(0.01, slot.duration);
        active = true;
      } else if (slot.cooldown > 0) {
        state = `${Math.ceil(slot.cooldown)}s`;
        progress = 1 - slot.cooldown / Math.max(0.01, slot.cooldownTotal);
        cooling = true;
      }
      el.button.classList.toggle('is-active', active);
      if (key === 'wing') el.button.setAttribute('aria-pressed', String(active));
      el.button.classList.toggle('is-cooling', cooling);
      el.button.classList.toggle('is-idle', key !== 'wing' && !active && !cooling);
      el.state.textContent = state;
      el.fill.style.width = `${Math.round(clamp(progress, 0, 1) * 100)}%`;
    }
  }

  /** The part of the hill's map in `part`, exactly as it is in the map drawn whole. */
  private buildMinimapStill(scale: number, dpr: number, part: MapWindow): HTMLCanvasElement | null {
    const canvas = document.createElement('canvas');
    canvas.width = part.width;
    canvas.height = part.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(dpr, dpr);
    const margin = MINIMAP_MARGIN_M * scale;
    this.mapRenderer.render(
      ctx,
      part.width / dpr,
      part.height / dpr,
      { scale, offsetX: margin - part.x / dpr, offsetY: margin - part.y / dpr },
      { ...DEFAULT_LAYER_STATE, showLabels: false, showBoundary: false, showScale: false, standingTrees: false },
      { route: this.route },
    );
    return canvas;
  }

  /** The map is drawn once (a large hill's a window at a time), then only turned and moved: the way ahead is always up. */
  private drawMinimap(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(MINIMAP_PX * dpr);
    if (this.minimapCanvas.width !== px) {
      this.minimapCanvas.width = this.minimapCanvas.height = px;
      this.minimapStill = null;
    }
    const scale = MINIMAP_PX / MINIMAP_SPAN_M;
    const { pos, heading } = this.ride;
    const { localWidth, localHeight } = this.hill.terrain;
    const part = mapWindow(
      {
        width: Math.ceil((localWidth + MINIMAP_MARGIN_M * 2) * scale * dpr),
        height: Math.ceil((localHeight + MINIMAP_MARGIN_M * 2) * scale * dpr),
      },
      this.minimapStill?.part ?? null,
      (pos.x + MINIMAP_MARGIN_M) * scale * dpr,
      (pos.z + MINIMAP_MARGIN_M) * scale * dpr,
      Math.hypot(0.5, MINIMAP_RIDER_Y) * px,
    );
    if (this.minimapStill?.part !== part) {
      const canvas = this.buildMinimapStill(scale, dpr, part);
      this.minimapStill = canvas && { canvas, part };
    }
    if (!this.minimapStill) return;
    const ctx = this.minimapCtx;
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
      this.minimapStill.canvas,
      part.x / dpr - (pos.x + MINIMAP_MARGIN_M) * scale,
      part.y / dpr - (pos.z + MINIMAP_MARGIN_M) * scale,
      part.width / dpr,
      part.height / dpr,
    );
    // Where the best time down this run was by now.
    const best = this.replayMode ? null : this.runClock.underWay(this.ride.gear);
    if (best?.bestShare != null) {
      const at = placeDown(best.run.local, best.bestShare);
      ctx.beginPath();
      ctx.arc(at.x * scale - pos.x * scale, at.z * scale - pos.z * scale, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#2f7f8c';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
    }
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
    this.quality.reset();
    const rect = this.container.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    if (width <= 1 || height <= 1) return;
    this.aspect = width / height;
    const detail = this.quality.detail;
    if (detail) this.pixelRatio = mobilePixelRatio(detail, width, height, window.devicePixelRatio || 1);
    this.stage.resize(width, height, this.pixelRatio, detail);
    this.gogglesPane.resize(width, height);
    this.photoMoved = true;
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
    /** Riding by itself. */
    watching: boolean;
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
      watching: this.autopilot !== null,
    };
  }
}
