/** Loads a hill package and turns it into the in-memory Hill model. */

import { aerialwayLabel, difficultyLabel, difficultyStyle } from './format';
import { DEFAULT_ZONE, FOREST_ZONES, placeRoll, sizeClass, treeSpecies, type SpeciesShare } from './forestZones';
import { HillProjection } from './projection';
import { Terrain } from '../terrain/terrain';
import { decodeTrees, Land, Surroundings, type HillTree } from '../terrain/surroundings';
import type {
  AreaInfo,
  BoundaryInfo,
  BuildingInfo,
  HillMeta,
  HillStats,
  LiftInfo,
  LonLat,
  NeighbourhoodData,
  RoadInfo,
  RunInfo,
  SkimapConfig,
  Vec2,
} from './types';

export interface ResolvedSkimap extends SkimapConfig {
  url: string;
}

export interface Hill {
  meta: HillMeta;
  terrain: Terrain;
  /** The hill and the land around it as one surface. */
  land: Land;
  trees: HillTree[];
  /** What its forest's trees of a height are, as shares: for woods drawn where no single tree is given. */
  speciesAt: (heightM: number) => readonly SpeciesShare[];
  neighbourhood: NeighbourhoodData | null;
  projection: HillProjection;
  runs: RunInfo[];
  /** Access on foot, separate from downhill terrain. */
  hikes?: { id: string; name: string; local: Vec2[]; oneWay: boolean }[];
  lifts: LiftInfo[];
  /** Glades, parks and open slopes mapped as areas; none for a package without `areas`. */
  areas: AreaInfo[];
  boundary: BoundaryInfo | null;
  forest: Vec2[][];
  buildings: BuildingInfo[];
  roads: RoadInfo[];
  skimap: ResolvedSkimap | null;
  stats: HillStats;
  /** Where the hill's own lamp posts stand, for a host that knows it: no package says. */
  lampPosts?: Vec2[];
}

export interface HillRawBundle {
  meta: HillMeta;
  terrainBuffer: ArrayBuffer;
  runsGeo: unknown;
  liftsGeo: unknown;
  boundaryGeo?: unknown;
  forestGeo?: unknown;
  buildingsGeo?: unknown;
  roadsGeo?: unknown;
  areasGeo?: unknown;
  skimapUrl?: string | null;
  surroundingsBuffer?: ArrayBuffer | null;
  treesBuffer?: ArrayBuffer | null;
  neighbourhood?: unknown;
}

interface GeoJsonFeature {
  type?: string;
  id?: string | number;
  properties?: Record<string, unknown> | null;
  geometry?: { type?: string; coordinates?: unknown } | null;
}

const asFeatures = (collection: unknown): GeoJsonFeature[] => {
  if (!collection || typeof collection !== 'object') return [];
  const features = (collection as { features?: unknown }).features;
  return Array.isArray(features) ? (features as GeoJsonFeature[]) : [];
};

function lineCoords(feature: GeoJsonFeature): number[][] {
  const geometry = feature.geometry;
  if (!geometry || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates)) return [];
  return (geometry.coordinates as unknown[]).filter(
    (p): p is number[] => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number',
  );
}

const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

function localLength(local: Vec2[]): number {
  let total = 0;
  for (let i = 1; i < local.length; i++) {
    total += Math.hypot(local[i].x - local[i - 1].x, local[i].z - local[i - 1].z);
  }
  return total;
}

/** Pure parser so tests can build a Hill from files without a browser fetch. */
export function buildHill(bundle: HillRawBundle): Hill {
  const { meta, terrainBuffer } = bundle;
  const projection = new HillProjection({
    zone: meta.terrain.utm.zone,
    northern: meta.terrain.utm.northern,
    west: meta.terrain.utm.west,
    north: meta.terrain.utm.north,
  });
  const terrain = new Terrain(meta.terrain, terrainBuffer);
  const around =
    meta.surroundings && bundle.surroundingsBuffer
      ? new Surroundings(meta.surroundings, bundle.surroundingsBuffer, meta.terrain.baseElevation)
      : null;
  const forestZone = meta.forest?.zone ?? DEFAULT_ZONE;
  if (!(forestZone in FOREST_ZONES)) throw new Error(`${meta.id} names a forest zone there is no table for: ${forestZone}`);
  const trees: HillTree[] = meta.trees && bundle.treesBuffer
    ? decodeTrees(meta.trees, bundle.treesBuffer).map((tree) => ({ ...tree, ...treeSpecies(forestZone, tree.heightM, placeRoll(tree.x, tree.z)) }))
    : [];

  const runOrdinals = new Map<string, number>();
  const access = (bundle.runsGeo as { hikes?: { id: number; name: string | null; coordinates: [number, number][]; oneWay: boolean }[] } | null)?.hikes;
  const hikes = (access ?? []).map((way) => ({
    id: `hike-${way.id}`, name: way.name ? `Hike · ${way.name}` : 'Hike on foot',
    local: way.coordinates.map(([lon, lat]) => projection.toLocal(lon, lat)), oneWay: way.oneWay,
  }));
  const runs: RunInfo[] = [];
  for (const feature of asFeatures(bundle.runsGeo)) {
    const coords = lineCoords(feature);
    if (coords.length < 2) continue;
    const props = feature.properties ?? {};
    const local = coords.map(([lon, lat]) => projection.toLocal(lon, lat));
    const difficulty = str(props.difficulty) ?? 'unknown';
    const style = difficultyStyle(difficulty);
    const name = str(props.name);
    let displayName = name;
    if (!displayName) {
      const ordinal = (runOrdinals.get(style.key) ?? 0) + 1;
      runOrdinals.set(style.key, ordinal);
      displayName = `${style.label} run ${ordinal}`;
    }
    const osmWayId = num(props.osmWayId, typeof feature.id === 'number' ? feature.id : 0);
    const startElevation = num(props.startElevation, terrain.elevationAt(local[0].x, local[0].z));
    const endElevation = num(
      props.endElevation,
      terrain.elevationAt(local[local.length - 1].x, local[local.length - 1].z),
    );
    runs.push({
      id: str(props.id) ?? `run-${osmWayId}`,
      osmWayId,
      kind: 'run',
      name,
      displayName,
      difficulty,
      difficultyLabel: difficultyLabel(difficulty),
      coordinates: coords.map(([lon, lat]) => ({ lon, lat })),
      local,
      lengthM: num(props.lengthM, localLength(local)),
      dropM: num(props.dropM, startElevation - endElevation),
      startElevation,
      endElevation,
      ...(num(props.widthM) > 0 ? { widthM: num(props.widthM) } : {}),
      ...(props.moguls === true ? { moguls: true } : {}),
      ...(props.gladed === true ? { gladed: true } : {}),
    });
  }

  const areas: AreaInfo[] = [];
  for (const feature of asFeatures(bundle.areasGeo)) {
    const props = feature.properties ?? {};
    const geometry = (feature as { geometry?: { type?: string; coordinates?: unknown } }).geometry;
    const pieces = (geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : []) as [number, number][][][];
    const kind = str(props.kind);
    areas.push({
      id: str(props.id) ?? `area-${num(props.osmId)}`,
      osmId: num(props.osmId),
      kind: kind === 'glade' || kind === 'park' ? kind : 'slope',
      name: str(props.name),
      difficulty: str(props.difficulty) ?? 'unknown',
      local: pieces.map((rings) => rings.map((ring) => ring.map(([lon, lat]) => projection.toLocal(lon, lat)))),
    });
  }

  const liftOrdinals = new Map<string, number>();
  const lifts: LiftInfo[] = [];
  for (const feature of asFeatures(bundle.liftsGeo)) {
    const coords = lineCoords(feature);
    if (coords.length < 2) continue;
    const props = feature.properties ?? {};
    const local = coords.map(([lon, lat]) => projection.toLocal(lon, lat));
    const aerialway = str(props.aerialway) ?? 'lift';
    const label = aerialwayLabel(aerialway);
    const name = str(props.name);
    let displayName = name;
    if (!displayName) {
      const ordinal = (liftOrdinals.get(aerialway) ?? 0) + 1;
      liftOrdinals.set(aerialway, ordinal);
      displayName = `${label} ${ordinal}`;
    }
    const osmWayId = num(props.osmWayId, typeof feature.id === 'number' ? feature.id : 0);
    const startElevation = num(props.startElevation, terrain.elevationAt(local[0].x, local[0].z));
    const endElevation = num(
      props.endElevation,
      terrain.elevationAt(local[local.length - 1].x, local[local.length - 1].z),
    );
    lifts.push({
      id: str(props.id) ?? `lift-${osmWayId}`,
      osmWayId,
      kind: 'lift',
      name,
      displayName,
      aerialway,
      aerialwayLabel: label,
      coordinates: coords.map(([lon, lat]) => ({ lon, lat })),
      local,
      lengthM: num(props.lengthM, localLength(local)),
      riseM: num(props.riseM, endElevation - startElevation),
      startElevation,
      endElevation,
    });
  }

  let boundary: BoundaryInfo | null = null;
  for (const feature of asFeatures(bundle.boundaryGeo)) {
    const geometry = feature.geometry;
    if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) continue;
    const ring = (geometry.coordinates as unknown[])[0];
    if (!Array.isArray(ring)) continue;
    const coords = (ring as unknown[]).filter(
      (p): p is number[] => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number',
    );
    if (coords.length < 3) continue;
    const props = feature.properties ?? {};
    boundary = {
      name: str(props.name),
      operator: str(props.operator),
      coordinates: coords.map(([lon, lat]) => ({ lon, lat })),
      local: coords.map(([lon, lat]) => projection.toLocal(lon, lat)),
    };
    break;
  }

  const forest: Vec2[][] = [];
  for (const feature of asFeatures(bundle.forestGeo)) {
    const geometry = feature.geometry;
    if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) continue;
    const ring = (geometry.coordinates as unknown[])[0];
    if (!Array.isArray(ring)) continue;
    const coords = (ring as unknown[]).filter(
      (p): p is number[] => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number',
    );
    if (coords.length < 3) continue;
    forest.push(coords.map(([lon, lat]) => projection.toLocal(lon, lat)));
  }

  const buildings: BuildingInfo[] = [];
  for (const feature of asFeatures(bundle.buildingsGeo)) {
    const geometry = feature.geometry;
    if (!geometry || geometry.type !== 'Polygon' || !Array.isArray(geometry.coordinates)) continue;
    const ring = (geometry.coordinates as unknown[])[0];
    if (!Array.isArray(ring)) continue;
    const coords = (ring as unknown[]).filter(
      (p): p is number[] => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number',
    );
    if (coords.length < 3) continue;
    const props = feature.properties ?? {};
    const osmWayId = num(props.osmWayId, typeof feature.id === 'number' ? feature.id : 0);
    buildings.push({
      id: str(props.id) ?? `building-${osmWayId}`,
      osmWayId,
      name: str(props.name),
      building: str(props.building) ?? 'yes',
      heightM: Math.max(3, num(props.heightM, 5.2)),
      coordinates: coords.map(([lon, lat]) => ({ lon, lat })),
      local: coords.map(([lon, lat]) => projection.toLocal(lon, lat)),
    });
  }

  const roads: RoadInfo[] = [];
  for (const feature of asFeatures(bundle.roadsGeo)) {
    const coords = lineCoords(feature);
    if (coords.length < 2) continue;
    const props = feature.properties ?? {};
    const osmWayId = num(props.osmWayId, typeof feature.id === 'number' ? feature.id : 0);
    roads.push({
      id: str(props.id) ?? `road-${osmWayId}`,
      osmWayId,
      name: str(props.name),
      highway: str(props.highway) ?? 'road',
      coordinates: coords.map(([lon, lat]) => ({ lon, lat })),
      local: coords.map(([lon, lat]) => projection.toLocal(lon, lat)),
    });
  }

  const skimap = meta.skimap && bundle.skimapUrl
    ? { ...meta.skimap, url: bundle.skimapUrl }
    : meta.skimap
      ? { ...meta.skimap, url: meta.skimap.image }
      : null;

  return {
    meta,
    terrain,
    land: new Land(terrain, around),
    trees,
    speciesAt: (heightM) => sizeClass(forestZone, heightM).species,
    neighbourhood: (bundle.neighbourhood as NeighbourhoodData | null | undefined) ?? null,
    projection,
    runs,
    hikes,
    lifts,
    areas,
    boundary,
    forest,
    buildings,
    roads,
    skimap,
    stats: meta.stats,
  };
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
  return res.json();
}

async function fetchBuffer(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
  return res.arrayBuffer();
}

async function fetchOptionalJson(url: string): Promise<unknown | null> {
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
  return res.json();
}

/** Loads a hill. `url` says where each file of its package is, starting with `hill.json`. */
export async function loadHill(url: (file: string) => string): Promise<Hill> {
  const meta = (await fetchJson(url('hill.json'))) as HillMeta;
  const [
    terrainBuffer,
    runsGeo,
    liftsGeo,
    boundaryGeo,
    forestGeo,
    buildingsGeo,
    roadsGeo,
    surroundingsBuffer,
    treesBuffer,
    neighbourhood,
    areasGeo,
  ] = await Promise.all([
    fetchBuffer(url(meta.terrain.file)),
    fetchJson(url(meta.runs.file)),
    fetchJson(url(meta.lifts.file)),
    meta.boundary ? fetchOptionalJson(url(meta.boundary.file)) : Promise.resolve(null),
    meta.forest ? fetchOptionalJson(url(meta.forest.file)) : Promise.resolve(null),
    meta.buildings ? fetchOptionalJson(url(meta.buildings.file)) : Promise.resolve(null),
    meta.roads ? fetchOptionalJson(url(meta.roads.file)) : Promise.resolve(null),
    meta.surroundings ? fetchBuffer(url(meta.surroundings.file)) : Promise.resolve(null),
    meta.trees ? fetchBuffer(url(meta.trees.file)) : Promise.resolve(null),
    meta.neighbourhood ? fetchOptionalJson(url(meta.neighbourhood.file)) : Promise.resolve(null),
    meta.areas ? fetchOptionalJson(url(meta.areas.file)) : Promise.resolve(null),
  ]);
  const skimapUrl = meta.skimap ? url(meta.skimap.image) : null;
  return buildHill({
    meta,
    terrainBuffer,
    runsGeo,
    liftsGeo,
    boundaryGeo,
    forestGeo,
    buildingsGeo,
    roadsGeo,
    surroundingsBuffer,
    treesBuffer,
    neighbourhood,
    areasGeo,
    skimapUrl,
  });
}

export type { LonLat };
