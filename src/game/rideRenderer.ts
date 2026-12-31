/**
 * What draws a ride, apart from the ride itself. `rideView.ts` works out where the rider, the
 * camera, the marks in the snow and the snow thrown up are, in plain numbers; a renderer makes
 * the picture. `world/rideStage.ts` is the one built in, on three.js. A host can give another
 * (`RideViewOptions.renderer`): every call takes numbers only, so one can sit on the far side
 * of a worker's messages. No three.js and no browser here.
 */

import type { Hill } from '../hill/loadHill';
import type { HillTree } from '../terrain/surroundings';
import type { Gear } from './rider';
import type { RideDetail } from './rideQuality';
import type { Rail } from './riding';
import type { RunField, RunFields } from './world/runField';
import type { LiftLine } from './world/lifts/liftLine';
import type { NightLamp } from './world/nightPlan';
import type { Others } from './world/others';
import type { SnowShape } from './world/snowShapes';
import type { Sight, SnowKind } from './world/sprayPuffs';

/**
 * Where the ride's light comes from: a low morning sun (`world/light.ts` says why), degrees. The
 * azimuth is clockwise from the hill grid's north. Another renderer lights the ride from here too,
 * so both pictures are lit from the same side.
 */
export const RIDE_SUN = { azimuthDegrees: 50, elevationDegrees: 8 } as const;

/** The camera's vertical field of view, degrees, and its near plane, metres. */
export const RIDE_LENS = { verticalFovDegrees: 58, nearM: 0.3 } as const;

/** Linear red, green, blue, each 0 to 1. */
export type LinearRgb = [number, number, number];

/** The light and weather the ride is drawn under, in plain numbers. */
export interface RideConditions {
  /** Where the sun is: degrees clockwise from the hill grid's north, and up from the horizon (below it at dusk and night). */
  sun: { azimuthDegrees: number; elevationDegrees: number };
  /** The colour of the sun's light and of the sky's, linear. */
  sunColour: LinearRgb;
  skyColour: LinearRgb;
  weather: 'clear' | 'overcast' | 'rain' | 'snow';
  /** Share of the sky under cloud, 0 to 1: 1 in overcast, rain and snow. */
  cloudCover: number;
  /** How far one can see, km. The ride's haze reaches about two thirds of the way to the sky's colour at a quarter of it. */
  visibilityKm: number;
  /**
   * The moon, which lights the ride once the sun has gone down: where it is (as `sun`) and its strength, 1 a full moon
   * on a clear night. It fades in as the sun sinks (none while the sun is up, all of it 6° under) and is dimmed by
   * cloud. Absent: no moon, and night is lit by the sky alone.
   */
  moon?: { azimuthDegrees: number; elevationDegrees: number; strength: number };
  /**
   * Which stars are over the hill: the right ascension due south, and how far north the hill is, degrees
   * (`world/nightSky.ts`). Absent: a night without stars.
   */
  stars?: { siderealDegrees: number; latitudeDegrees: number };
}

/**
 * The rider's headlamp: its colour (linear), how far it reaches, half the width of its beam, and the sun's height under
 * which the rider has it on unless they say otherwise.
 */
export const RIDE_LAMP = { colour: [1, 0.86, 0.68] as LinearRgb, reachM: 90, halfAngleDegrees: 36, onBelowDegrees: -2 } as const;

/** An sRGB colour (`#rrggbb`) as linear numbers, as three.js reads one. */
export function linearRgb(hex: string): LinearRgb {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);
  };
  return [channel(0), channel(1), channel(2)];
}

/**
 * The ride's own light: the low warm morning sun (`RIDE_SUN`), its sun and sky colours (`world/light.ts`), a clear sky,
 * and the haze it has always had (12 km).
 */
export const RIDE_CONDITIONS: RideConditions = {
  sun: { ...RIDE_SUN },
  sunColour: linearRgb('#ffc393'),
  skyColour: linearRgb('#c3b4ea'),
  weather: 'clear',
  cloudCover: 0,
  visibilityKm: 12,
  // Opposite the sun and low, as a near-full moon rises against a low sun; it lights nothing while the sun is up.
  moon: { azimuthDegrees: 230, elevationDegrees: 8, strength: 0.85 },
};

/** The paints a cabin can have. `mixed`: red on one lift and teal on the next. */
export const CABIN_PAINTS = ['mixed', 'red', 'teal', 'yellow', 'green', 'white', 'black'] as const;
export type CabinPaint = (typeof CABIN_PAINTS)[number];
/** `classic`: a body to the elbow, open racks and a pale roof. `panorama`: rounded, glass nearly to the floor. */
export const CABIN_DESIGNS = ['classic', 'panorama'] as const;
export type CabinDesign = (typeof CABIN_DESIGNS)[number];

/** What the ride adds to the hill by choice, not from its map: a host offers these, and says so. */
export interface RideDress {
  /** Runs with lamp posts by night: those the hill's data marks as lit (`RunInfo.lit`), every groomed one, or none. */
  floodlights: 'mapped' | 'groomed' | 'none';
  cabin: CabinDesign;
  cabinPaint: CabinPaint;
  /** Other people on the runs and the lifts, made up for company. */
  others: 'none' | 'some' | 'many';
}
export const RIDE_DRESS: RideDress = { floodlights: 'mapped', cabin: 'classic', cabinPaint: 'mixed', others: 'some' };

/** Metres on the hill's own plane: `x` east, `y` up, `z` south. */
export interface Point3 {
  x: number;
  y: number;
  z: number;
}

/** The hill as the ride and its picture both need it, worked out once so the two cannot differ. */
export interface RideWorld {
  /** Where the groomed snow is, and how firm: the field in use when the ride starts. */
  field: RunField;
  /**
   * The same, as the rider moves: one field for a hill that fits one (`whole`), else the window round
   * the rider (`world/runField.ts`). A renderer is told of each new one by `setField`.
   */
  fields: RunFields;
  /** Jumps and moguls: snow shaped on top of the ground. */
  shapes: SnowShape[];
  /** The same clear trees, in the same order, at their surveyed height, for a host renderer. */
  surveyedTrees: HillTree[];
  /** The trees clear of the runs and lifts, at the height the ride's own picture draws them. */
  trees: HillTree[];
  rails: Rail[];
  /** The lifts, as worked out from the map: where they stand, and what moves along them at a moment of the clock. */
  lifts: LiftLine[];
  /** How the lifts and the runs are dressed, and the lamps and people that go with it; all are replaced by `RideView.setDress`. */
  dress: RideDress;
  lamps: NightLamp[];
  others: Others;
}

/** How a rider on a lift is carried, and by which of its chairs, cabins or bars (`LiftLine.carrier`). */
export interface LiftSeat {
  /** `stand`: on their own feet, waiting, gliding clear or on a belt. */
  kind: 'stand' | 'chair' | 'cabin' | 'tow';
  /** Its place in `RideWorld.lifts`. */
  lift: number;
  /** -1 for none. */
  carrier: number;
  /** A chair's safety bar: 0 up to 1 down. */
  bar: number;
}

/** The rider at one moment, as the figure is posed from it. */
export interface RiderPose {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Unit normal of the snow under the rider. */
  normal: Point3;
  speed: number;
  climb: number;
  /** -1 left to 1 right. */
  lean: number;
  tuck: number;
  windup: number;
  slide: number;
  plough: number;
  backwards: boolean;
  spin: number;
  push: number;
  fallen: boolean;
  grounded: boolean;
  grabbing: boolean;
  wing: boolean;
  /** Flight control, from a dive (-1) to a flare (1). */
  pitch?: number;
  suit: boolean;
  lying: boolean;
  onLift: boolean;
  /** How the lift carries them; towed when absent. */
  seat?: LiftSeat;
  /** The edge in the snow, on the scale of `lean`, which it follows; `lean` when absent. */
  bite?: number;
  /** Edges driven over inside a turn, 0 to 1. */
  deep?: number;
  /** What the legs carry, in body weights; 1 when absent. */
  weight?: number;
  /** On a rail. */
  onRail?: boolean;
  /** Seconds since the rider left the snow, and until they meet it again; while off it. */
  airTime?: number;
  airLeft?: number;
  /** How fast the rider last met the snow, m/s across it, and how many seconds ago. */
  impact?: number;
  landed?: number;
  /** Seconds left down in the snow after a fall. */
  down?: number;
  /** The pole last touched at a change of edges (-1 left, 1 right) and how many seconds ago. */
  pole?: number;
  poled?: number;
  /** Branches last brushed, on which side, and how many seconds ago. */
  brush?: number;
  brushed?: number;
  /** How deep the rider has sunk in soft snow, metres: only the figure is lowered, never the ride (`powderSink.ts`). */
  sunk?: number;
  /** Seen from the rider's own eyes, which the hands are carried for. */
  fromHead?: boolean;
}

/** A tree whose snow has come off: what stands within `reachM` of a place, up to `topY`, is bare by `share`, 0 to 1. */
export interface BareCrown {
  x: number;
  z: number;
  reachM: number;
  /** Metres above sea level. */
  topY: number;
  share: number;
}

/** One frame's view: the camera looks from `eye` at `target`. */
export interface RideViewpoint {
  eye: Point3;
  target: Point3;
  /** The rider's feet: the light, the near trees and the marks in the snow keep to them. */
  rider: Point3;
  /** False in first person, when nothing can stand between the camera and the rider. */
  riderInView: boolean;
  /** How far the head is laid over to the right, degrees; level when absent. Only the first-person view leans. */
  rollDegrees?: number;
  /** Where the picture begins, metres from the eye; `RIDE_LENS.nearM` when absent. */
  nearM?: number;
  /** The lens as it opens with speed, degrees; a renderer for which a new lens is costly keeps `RIDE_LENS`. */
  fovDegrees?: number;
  /**
   * The ride's clock at this moment, seconds: what moves by itself on the hill (a lift's chairs) stands where the clock
   * puts it, so a replay shows it where it was. It stops when the ride is paused.
   */
  clock?: number;
  /** The rider's place on a lift, while on one. */
  seat?: LiftSeat;
  /** The rider's headlamp when it is on: where it is, and the way it points (a unit vector). */
  lamp?: { at: Point3; toward: Point3 };
}

export interface RideRendererSetup {
  /** The ride's own canvas, already in the page under its buttons and panels. */
  canvas: HTMLCanvasElement;
  hill: Hill;
  world: RideWorld;
  /** Start with mobile texture sizes. Live detail follows the actual frame rate. */
  lowPower: boolean;
  /** The light and weather to start under (`RIDE_CONDITIONS` when the host gives none). */
  conditions: RideConditions;
}

export interface RideRenderer {
  /** Keep the rider at the start while an asynchronous renderer draws the first frame. */
  readonly waiting?: boolean;
  /**
   * Whether this picture draws `RideWorld.surveyedTrees`, not the lower `RideWorld.trees`: the rider in the air is
   * stopped by a tree up to the top that is seen. Read at every step, so it may change if one picture takes over from another.
   */
  readonly fullHeightTrees?: boolean;
  /** The canvas a clip is recorded from, or null when the picture is not on one in this page. */
  readonly canvas: HTMLCanvasElement | null;
  setGear(gear: Gear): void;
  /** `headless`: shown without the head, the goggles and the pack, as the rider's own eyes see them. */
  showRider(shown: boolean, headless?: boolean): void;
  /** A line to follow, already lifted clear of the snow, or none. */
  setRoute(line: readonly Point3[] | null): void;
  /** Puts the rider in a pose: at once when `dt` is 0, eased towards it otherwise. */
  poseRider(pose: RiderPose, dt: number): void;
  /** The marks in the snow are kept around the rider: centre them here before pressing. */
  moveTracks(x: number, z: number): void;
  /** Presses a mark from `a` to `b`, `halfWidthM` to each side. */
  pressTrack(ax: number, az: number, bx: number, bz: number, halfWidthM: number, depth: number): void;
  clearTracks(): void;
  /** Throws one bit of snow from a place at a speed, metres a second: a puff of the fine part, or the `kind` said. */
  throwSnow(x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number, kind?: SnowKind): void;
  /** Moves the snow in the air on by `dt` seconds, its mist thin along `sight`. */
  stepSnow(dt: number, sight?: Sight, wind?: { x: number; z: number }): void;
  clearSnow(): void;
  draw(view: RideViewpoint): void;
  /** Change the drawing buffers and optional mobile detail together, before the next draw. */
  resize(width: number, height: number, pixelRatio: number, detail?: RideDetail): void;
  /** Gives up some finish for speed when frames run slow. False when there is no more to give. */
  lighten(): boolean;
  /** Draws under other light and weather from the next picture, without starting anything again. */
  setConditions(conditions: RideConditions): void;
  /** `RideWorld.dress`, `lamps` and `others` have changed: draw them so from the next picture. */
  setDress?(): void;
  /** The trees nearest the rider whose snow has come off, instead of those given before. */
  setBare?(crowns: readonly BareCrown[]): void;
  /** On a hill larger than one run field, the field round the rider has moved (`RideWorld.fields`). */
  setField?(field: RunField): void;
  dispose(): void;
}

export type RideRendererFactory = (setup: RideRendererSetup) => RideRenderer;
