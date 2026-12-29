/** Shared data types for a hill package (hill.json + terrain + GeoJSON). */

import type { ForestZone } from './forestZones';

export interface LonLat {
  lon: number;
  lat: number;
}

export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface Vec2 {
  /** metres east of the terrain grid's west edge */
  x: number;
  /** metres south of the terrain grid's north edge */
  z: number;
}

export interface HillAttribution {
  id: string;
  name: string;
  data?: string;
  licence: string;
  url?: string;
}

export interface TerrainStats {
  minElevation: number;
  maxElevation: number;
  reliefM: number;
  meanElevation: number;
  gridMinElevation: number;
  gridMaxElevation: number;
  areaM2: number;
  areaHa: number;
  areaAcres: number;
  meanSlopeDeg: number;
  steepestSlopeDegP95: number;
  maxSlopeDeg: number;
  gridWidth: number;
  gridHeight: number;
  gridSpacingM: number;
  gridExtentM: { width: number; height: number };
}

export interface TerrainMeta {
  file: string;
  width: number;
  height: number;
  encoding: 'int16-decimetres';
  baseElevation: number;
  pixelSize: number;
  /** UTM corner of the north-west grid vertex; grid pixelSize is in metres. */
  utm: {
    zone: number;
    northern: boolean;
    west: number;
    north: number;
  };
  bounds: Bounds;
  stats: TerrainStats;
}

export interface HillStats {
  runs: number;
  runsByDifficulty: Record<string, number>;
  lifts: number;
  liftsByType: Record<string, number>;
  totalPisteM: number;
  totalPisteKm: number;
  totalLiftM: number;
  longestRunM: number;
  longestRunOsmWayId: number | null;
  maxLiftRiseM: number;
  verticalDropM: number;
  summitElevation: number;
  baseElevation: number;
  areaHa: number;
  areaAcres: number;
}

/**
 * Optional trail map / ski map image. If `bounds` is omitted the image is drawn across
 * the terrain grid extent (the usual case for a piste map of the same hill).
 */
export interface SkimapConfig {
  image: string;
  bounds?: Bounds;
  attribution?: string;
  note?: string;
}

/** Coarse ground and canopy for the land around the hill (scripts/build_surroundings.py). */
export interface SurroundingsMeta {
  file: string;
  grid: number;
  cellM: number;
  /** Local metres of the first grid point. */
  x: number;
  z: number;
  /** The share of each reading HRDEM had no LiDAR for: its ground came from MRDEM there, and no cover. */
  noLidar?: Record<string, number>;
}

/** Single trees detected in a canopy height raster. */
export interface TreesMeta {
  file: string;
  count: number;
  x: number;
  z: number;
  spanM: number;
  /** Metres in one step of a tree's place: 0.05 (1/20 m) unless given, so a square of up to 3,276 m. */
  unitM?: number;
  /** The cells the trees were found in, metres: 1 unless given. */
  cellM?: number;
  /** When a cap applies: how many were found, and the most kept (an even thinning). */
  found?: number;
  most?: number;
}

/** Houses and roads around the hill, already in local metres as [x, z] pairs. */
export interface NeighbourhoodData {
  buildings: [number, number][][];
  roads: { width: number; points: [number, number][] }[];
}

export interface HillMeta {
  format: number;
  id: string;
  name: string;
  shortName?: string;
  region?: string;
  operator?: string | null;
  website?: string | null;
  wikidata?: string | null;
  center: LonLat;
  terrain: TerrainMeta;
  boundary: { file: string; approximate?: boolean };
  /** The woods' outlines, and the zone that says what species the hill's trees are (`hill/forestZones.ts`; `SBS` without one). */
  forest?: { file: string; zone?: ForestZone };
  buildings?: { file: string };
  roads?: { file: string };
  runs: { file: string };
  lifts: { file: string };
  /** Glades, parks and open slopes mapped as areas rather than lines. */
  areas?: { file: string };
  skimap?: SkimapConfig | null;
  surroundings?: SurroundingsMeta;
  trees?: TreesMeta;
  neighbourhood?: { file: string };
  stats: HillStats;
  attribution?: HillAttribution[];
  sources?: Record<string, string>;
}

export interface RunInfo {
  id: string;
  osmWayId: number;
  kind: 'run';
  name: string | null;
  displayName: string;
  difficulty: string;
  difficultyLabel: string;
  coordinates: LonLat[];
  local: Vec2[];
  lengthM: number;
  dropM: number;
  startElevation: number;
  endElevation: number;
  /** Set only when the data gives them. */
  widthM?: number;
  moguls?: boolean;
  /** Skied among the trees, ungroomed: its trees stand. */
  gladed?: boolean;
  /** Mapped as lit after dark. A run without it is not known to be dark. */
  lit?: boolean;
}

/** A glade, park or open slope mapped as an area. */
export interface AreaInfo {
  id: string;
  osmId: number;
  kind: 'glade' | 'park' | 'slope';
  name: string | null;
  difficulty: string;
  /** Each piece: its outline, then any holes, in local metres. */
  local: Vec2[][][];
}

export interface LiftInfo {
  id: string;
  osmWayId: number;
  kind: 'lift';
  name: string | null;
  displayName: string;
  aerialway: string;
  aerialwayLabel: string;
  coordinates: LonLat[];
  local: Vec2[];
  lengthM: number;
  riseM: number;
  startElevation: number;
  endElevation: number;
  /**
   * How the lift runs, where it is known: seats in a chair or cabin, people carried an hour, and minutes to the top.
   * What is missing is taken from the usual lift of its kind (`game/world/lifts/liftLine.ts`).
   */
  seats?: number;
  perHour?: number;
  rideMinutes?: number;
  /** The outline of the station building at each end, in local metres. */
  stations?: { bottom?: Vec2[]; top?: Vec2[] };
}

export interface BoundaryInfo {
  name: string | null;
  operator?: string | null;
  coordinates: LonLat[];
  local: Vec2[];
}

/** Surrounding building footprint (optional hill package layer, e.g. from OSM). */
export interface BuildingInfo {
  id: string;
  osmWayId: number;
  name: string | null;
  building: string;
  heightM: number;
  coordinates: LonLat[];
  local: Vec2[];
}

/** Surrounding road or track (optional hill package layer, e.g. from OSM). */
export interface RoadInfo {
  id: string;
  osmWayId: number;
  name: string | null;
  highway: string;
  coordinates: LonLat[];
  local: Vec2[];
}

export type HillFeature = RunInfo | LiftInfo;
