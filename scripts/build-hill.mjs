#!/usr/bin/env node
// Builds a hill package (README, "Hill package format") from the hill's config and two local
// extracts. Everything that belongs to one hill is in its config, scripts/hills/<id>.json
// (README, "Building a hill package"); nothing about a hill is in this file.
//
//   <hill>        a config's id (scripts/hills/<id>.json) or the path of a config file
//   --osm <file>  OpenStreetMap JSON ({elements:[...]}, as the API's map call or Overpass give it)
//                 for the config's osm.bbox; default sources/<id>/osm.json, or HILL_OSM
//   --dem <file>  bare-earth DEM GeoTIFF in the config's UTM zone, at its dem.resolutionM
//                 (scripts/fetch_dem.py makes it from dem.tiles); default sources/<id>/dem.tif, or HILL_DEM
//   --out <dir>   default the config's out folder
//
// Usage:
//   node scripts/build-hill.mjs hart-highlands --osm /path/to/osm.json --dem /path/to/dem.tif
//
// The raw sources stay out of git (sources/ is ignored); the derived package is committed
// with the attribution the config lists. scripts/build_surroundings.py runs after it.

import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pisteCollection } from './hikes.mjs';
import { fromFile } from 'geotiff';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) out[key] = true;
    else { out[key] = next; i++; }
  }
  return out;
}

// ---- the hill's config ----

const args = parseArgs(process.argv.slice(2));
const hillArg = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !(all[i - 1] ?? '').startsWith('--'));
if (!hillArg) throw new Error('Name a hill: node scripts/build-hill.mjs <id or config.json> --osm … --dem …');
const configPath = hillArg.endsWith('.json')
  ? path.resolve(hillArg)
  : path.join(REPO_ROOT, 'scripts/hills', `${hillArg}.json`);
const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
for (const key of ['id', 'out', 'osm', 'projection', 'dem', 'terrain', 'attribution']) {
  if (config[key] == null) throw new Error(`${configPath} has no ${key}`);
}

// ---- UTM in the config's zone (WGS 84 ellipsoid; NAD83 differs from it by under 2 m) ----

const UTM_ZONE = config.projection.utmZone;
const UTM_NORTHERN = config.projection.northern !== false;
const UTM_CENTRAL_MERIDIAN = UTM_ZONE * 6 - 183;
const FALSE_NORTHING = UTM_NORTHERN ? 0 : 10000000;
const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_K0 = 0.9996;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);
const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);

function lonLatToUtm(lon, lat) {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;
  const lam0 = (UTM_CENTRAL_MERIDIAN * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  const T = Math.tan(phi) ** 2;
  const C = WGS84_EP2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * (lam - lam0);
  const e2 = WGS84_E2;
  const M =
    WGS84_A *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));
  const x =
    WGS84_K0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * WGS84_EP2) * A ** 5) / 120) +
    500000;
  const y =
    WGS84_K0 *
    (M +
      N * Math.tan(phi) *
        (A ** 2 / 2 +
          ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 +
          ((61 - 58 * T + T ** 2 + 600 * C - 330 * WGS84_EP2) * A ** 6) / 720)) +
    FALSE_NORTHING;
  return [x, y];
}

function utmToLonLat(easting, northing) {
  const x = easting - 500000;
  const y = northing - FALSE_NORTHING;
  const M = y / WGS84_K0;
  const e2 = WGS84_E2;
  const mu = M / (WGS84_A * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const sin1 = Math.sin(phi1);
  const cos1 = Math.cos(phi1);
  const tan1 = Math.tan(phi1);
  const C1 = WGS84_EP2 * cos1 * cos1;
  const T1 = tan1 * tan1;
  const N1 = WGS84_A / Math.sqrt(1 - e2 * sin1 * sin1);
  const R1 = (WGS84_A * (1 - e2)) / (1 - e2 * sin1 * sin1) ** 1.5;
  const D = x / (N1 * WGS84_K0);
  const lat =
    phi1 -
    (N1 * tan1) / R1 *
      (D ** 2 / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * WGS84_EP2) * D ** 4) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * WGS84_EP2 - 3 * C1 ** 2) * D ** 6) / 720);
  const lon =
    (UTM_CENTRAL_MERIDIAN * Math.PI) / 180 +
    (D -
      ((1 + 2 * T1 + C1) * D ** 3) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * WGS84_EP2 + 24 * T1 ** 2) * D ** 5) / 120) /
      cos1;
  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

// ---- helpers ----

/** The UTM zone a GeoTIFF's keys name (NAD83, NAD83(CSRS) or WGS 84, north), or null. */
function utmZoneOf(keys) {
  const code = keys?.ProjectedCSTypeGeoKey;
  if (code >= 26901 && code <= 26923) return code - 26900;
  if (code >= 32601 && code <= 32660) return code - 32600;
  const csrs = { 3154: 7, 3155: 8, 3156: 9, 3157: 10, 2955: 11, 2956: 12, 2957: 13, 3158: 14, 3159: 15, 3160: 16, 2958: 17, 2959: 18, 2960: 19, 2961: 20, 2962: 21, 3761: 22 };
  if (csrs[code]) return csrs[code];
  const named = /UTM zone (\d+)N/i.exec(keys?.GTCitationGeoKey ?? keys?.PCSCitationGeoKey ?? '');
  return named ? Number(named[1]) : null;
}

const round = (v, digits) => {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
};
const roundCoord = (v) => round(v, 7);
const mean = (arr) => arr.reduce((s, v) => s + v, 0) / Math.max(1, arr.length);

function lineLength(xs, ys) {
  let d = 0;
  for (let i = 1; i < xs.length; i++) d += Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  return d;
}

function polygonArea(xs, ys) {
  let a = 0;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) a += xs[j] * ys[i] - xs[i] * ys[j];
  return Math.abs(a) / 2;
}

function pointInPolygon(x, y, xs, ys) {
  let inside = false;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    if (ys[i] > y !== ys[j] > y && x < ((xs[j] - xs[i]) * (y - ys[i])) / (ys[j] - ys[i]) + xs[i]) {
      inside = !inside;
    }
  }
  return inside;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[idx];
}

function closeRing(coords) {
  if (coords.length < 3) return coords;
  const a = coords[0];
  const b = coords[coords.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) return [...coords, [a[0], a[1]]];
  return coords;
}

// ---- main ----

const osmPath = path.resolve(args.osm ?? process.env.HILL_OSM ?? path.join(REPO_ROOT, 'sources', config.id, 'osm.json'));
const demPath = path.resolve(args.dem ?? process.env.HILL_DEM ?? path.join(REPO_ROOT, 'sources', config.id, 'dem.tif'));
const outDir = path.resolve(typeof args.out === 'string' ? args.out : path.join(REPO_ROOT, config.out));

const osm = JSON.parse(await fs.readFile(osmPath, 'utf8'));
const nodes = new Map();
for (const el of osm.elements) {
  if (el.type === 'node' && typeof el.lon === 'number' && typeof el.lat === 'number') {
    nodes.set(el.id, [el.lon, el.lat]);
  }
}
const excluded = new Set(config.osm.excludeWays);
const ways = osm.elements.filter((el) => el.type === 'way' && Array.isArray(el.nodes) && !excluded.has(el.id));
const wayCoords = (way) => way.nodes.filter((id) => nodes.has(id)).map((id) => nodes.get(id));

// A model extent is only for framing and cropping. Never assign it an OSM id.
const extent = config.osm.extentMarginM ? osm.modelExtent : null;
if (config.osm.extentMarginM && !extent) throw new Error('Missing model extent. Prepare this extract with fetch_sources.py');
const hillWay = extent ? { tags: { name: 'Approximate model extent' } } : ways.find((w) => w.id === config.osm.boundaryWay);
if (!hillWay) throw new Error(`The OSM extract has no way ${config.osm.boundaryWay}, the hill's boundary in its config`);
const hillRing = closeRing(extent ?? wayCoords(hillWay));
const hillUtm = hillRing.map(([lon, lat]) => lonLatToUtm(lon, lat));
const hillXs = hillUtm.map((p) => p[0]);
const hillYs = hillUtm.map((p) => p[1]);

// ---- DEM ----

const tiff = await fromFile(demPath);
const image = await tiff.getImage();
const demW = image.getWidth();
const demH = image.getHeight();
const [band] = await image.readRasters({ samples: [0] });
const tie = (await image.getTiePoints())[0];
const demOx = tie.x; // easting of upper-left edge (pixel center at +0.5)
const demOy = tie.y; // northing of upper-left edge
const demResX = image.getResolution()[0];
const demResY = Math.abs(image.getResolution()[1]);
const DEM_RES = config.dem.resolutionM;
if (Math.abs(demResX - DEM_RES) > 1e-6 || Math.abs(demResY - DEM_RES) > 1e-6) {
  throw new Error(`Expected a ${DEM_RES} m DEM, got ${demResX} x ${demResY}`);
}
const demZone = utmZoneOf(image.getGeoKeys());
if (demZone !== null && demZone !== UTM_ZONE) throw new Error(`The DEM is in UTM zone ${demZone}, the config says ${UTM_ZONE}`);
if (demZone === null) console.warn('Could not read the DEM\'s UTM zone; taking the config\'s on trust');

function bilinearDem(x, y) {
  const fc = Math.min(demW - 1, Math.max(0, (x - demOx) / DEM_RES - 0.5));
  const fr = Math.min(demH - 1, Math.max(0, (demOy - y) / DEM_RES - 0.5));
  const c0 = Math.floor(fc);
  const r0 = Math.floor(fr);
  const c1 = Math.min(demW - 1, c0 + 1);
  const r1 = Math.min(demH - 1, r0 + 1);
  const u = fc - c0;
  const v = fr - r0;
  const v00 = band[r0 * demW + c0];
  const v10 = band[r0 * demW + c1];
  const v01 = band[r1 * demW + c0];
  const v11 = band[r1 * demW + c1];
  return (v00 * (1 - u) + v10 * u) * (1 - v) + (v01 * (1 - u) + v11 * u) * v;
}

function elevationAtUtm(x, y) {
  const v = bilinearDem(x, y);
  return v > -100 ? v : NaN;
}

// Crop around the hill boundary with margin, taking every STEP-th DEM sample.
const MARGIN_M = config.terrain.marginM;
const PIXEL_M = config.terrain.pixelM;
const STEP = PIXEL_M / DEM_RES;
if (!Number.isInteger(STEP) || STEP < 1) throw new Error(`terrain.pixelM ${PIXEL_M} is not a whole number of ${DEM_RES} m DEM cells`);
const c0 = Math.max(0, Math.round((Math.min(...hillXs) - MARGIN_M - demOx) / DEM_RES - 0.5));
const r0 = Math.max(0, Math.round((demOy - (Math.max(...hillYs) + MARGIN_M)) / DEM_RES - 0.5));
const cLast = Math.min(demW - 1, Math.round((Math.max(...hillXs) + MARGIN_M - demOx) / DEM_RES - 0.5));
const rLast = Math.min(demH - 1, Math.round((demOy - (Math.min(...hillYs) - MARGIN_M)) / DEM_RES - 0.5));
const width = Math.floor((cLast - c0) / STEP) + 1;
const height = Math.floor((rLast - r0) / STEP) + 1;
const westEasting = demOx + (c0 + 0.5) * DEM_RES;
const northNorthing = demOy - (r0 + 0.5) * DEM_RES;
if (width * height > 4_000_000) {
  console.warn(`A ${width} x ${height} terrain grid is far past what the ride has been tried with (README, "A large hill")`);
}

// Grid heights row 0 = north, col 0 = west.
const heights = new Float32Array(width * height);
let minElev = Infinity;
let maxElev = -Infinity;
for (let row = 0; row < height; row++) {
  const demRow = r0 + row * STEP;
  for (let col = 0; col < width; col++) {
    const demCol = c0 + col * STEP;
    const v = band[demRow * demW + demCol];
    if (!(v > -100)) throw new Error(`DEM nodata at row ${demRow}, col ${demCol}`);
    heights[row * width + col] = v;
    if (v < minElev) minElev = v;
    if (v > maxElev) maxElev = v;
  }
}

const baseElevation = Math.floor(minElev * 10) / 10;
const int16 = new Int16Array(width * height);
for (let i = 0; i < heights.length; i++) {
  int16[i] = Math.round((heights[i] - baseElevation) * 10);
}
const bin = Buffer.alloc(width * height * 2);
for (let i = 0; i < int16.length; i++) bin.writeInt16LE(int16[i], i * 2);

const localWidth = (width - 1) * PIXEL_M;
const localHeight = (height - 1) * PIXEL_M;
const localFromUtm = (x, y) => ({ x: x - westEasting, z: northNorthing - y });
const localFromLonLat = (lon, lat) => {
  const [x, y] = lonLatToUtm(lon, lat);
  return localFromUtm(x, y);
};
const elevationAtLocal = (x, z, h = heights) => {
  const fc = Math.min(width - 1, Math.max(0, x / PIXEL_M));
  const fr = Math.min(height - 1, Math.max(0, z / PIXEL_M));
  const c0i = Math.floor(fc);
  const r0i = Math.floor(fr);
  const c1i = Math.min(width - 1, c0i + 1);
  const r1i = Math.min(height - 1, r0i + 1);
  const u = fc - c0i;
  const v = fr - r0i;
  return (
    (h[r0i * width + c0i] * (1 - u) + h[r0i * width + c1i] * u) * (1 - v) +
    (h[r1i * width + c0i] * (1 - u) + h[r1i * width + c1i] * u) * v
  );
};
const terrainElevation = (lon, lat) => {
  const [x, y] = lonLatToUtm(lon, lat);
  return elevationAtUtm(x, y);
};

// Geographic bounds of the grid corners.
const cornerLl = [
  utmToLonLat(westEasting, northNorthing),
  utmToLonLat(westEasting + localWidth, northNorthing),
  utmToLonLat(westEasting, northNorthing - localHeight),
  utmToLonLat(westEasting + localWidth, northNorthing - localHeight),
];
const geographicBounds = {
  west: roundCoord(Math.min(...cornerLl.map((p) => p[0]))),
  south: roundCoord(Math.min(...cornerLl.map((p) => p[1]))),
  east: roundCoord(Math.max(...cornerLl.map((p) => p[0]))),
  north: roundCoord(Math.max(...cornerLl.map((p) => p[1]))),
};

// ---- boundary & centroid ----

const hillLocalRing = hillRing.map(([lon, lat]) => localFromLonLat(lon, lat));
const hillLocalXs = hillLocalRing.map((p) => p.x);
const hillLocalYs = hillLocalRing.map((p) => p.z);
const areaM2 = polygonArea(hillLocalXs, hillLocalYs); // local is metres, orientation preserved

function polygonCentroid(xs, ys) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    const cross = xs[j] * ys[i] - xs[i] * ys[j];
    a += cross;
    cx += (xs[j] + xs[i]) * cross;
    cy += (ys[j] + ys[i]) * cross;
  }
  if (Math.abs(a) < 1e-9) return [mean(xs), mean(ys)];
  return [cx / (3 * a), cy / (3 * a)];
}
const [centroidLocalX, centroidLocalZ] = polygonCentroid(hillLocalXs, hillLocalYs);
const [centerLon, centerLat] = utmToLonLat(westEasting + centroidLocalX, northNorthing - centroidLocalZ);

// Terrain stats over the hill boundary (grid vertices inside the OSM polygon).
const insideElevations = [];
const insideSlopes = [];
for (let row = 0; row < height; row++) {
  for (let col = 0; col < width; col++) {
    const x = col * PIXEL_M;
    const z = row * PIXEL_M;
    if (!pointInPolygon(x, z, hillLocalXs, hillLocalYs)) continue;
    const h = heights[row * width + col];
    insideElevations.push(h);
    const hx0 = heights[row * width + Math.max(0, col - 1)];
    const hx1 = heights[row * width + Math.min(width - 1, col + 1)];
    const hz0 = heights[Math.max(0, row - 1) * width + col];
    const hz1 = heights[Math.min(height - 1, row + 1) * width + col];
    const sx = (hx1 - hx0) / (Math.max(0, col - 1) === col - 1 && col > 0 ? 2 * PIXEL_M : PIXEL_M) || 0;
    const sz = (hz1 - hz0) / (Math.max(0, row - 1) === row - 1 && row > 0 ? 2 * PIXEL_M : PIXEL_M) || 0;
    insideSlopes.push((Math.atan(Math.hypot(sx, sz)) * 180) / Math.PI);
  }
}
const sortedSlopes = [...insideSlopes].sort((a, b) => a - b);
// A loop, not a spread: a large hill has more heights than a call takes arguments.
const insideMin = insideElevations.reduce((a, b) => Math.min(a, b), Infinity);
const insideMax = insideElevations.reduce((a, b) => Math.max(a, b), -Infinity);
const terrainStats = {
  minElevation: round(insideMin, 1),
  maxElevation: round(insideMax, 1),
  reliefM: round(insideMax - insideMin, 1),
  meanElevation: round(mean(insideElevations), 1),
  gridMinElevation: round(minElev, 1),
  gridMaxElevation: round(maxElev, 1),
  areaM2: round(areaM2, 1),
  areaHa: round(areaM2 / 10000, 2),
  areaAcres: round(areaM2 / 4046.8564224, 1),
  meanSlopeDeg: round(mean(insideSlopes), 1),
  steepestSlopeDegP95: round(percentile(sortedSlopes, 0.95), 1),
  maxSlopeDeg: round(sortedSlopes[sortedSlopes.length - 1] ?? 0, 1),
  gridWidth: width,
  gridHeight: height,
  gridSpacingM: PIXEL_M,
  gridExtentM: { width: localWidth, height: localHeight },
};

// ---- runs & lifts ----

const DIFFICULTY_ORDER = ['easy', 'intermediate', 'advanced', 'expert'];
// Match the Canadian green-circle rating used by the trail map.
const difficultyOf = (tags) => tags['piste:difficulty'] === 'novice' ? 'easy' : tags['piste:difficulty'] ?? 'unknown';
const runsFeatures = [];
const liftsFeatures = [];

function makeLineFeature(way, kind) {
  const coords = wayCoords(way);
  if (coords.length < 2) return null;
  const elevs = coords.map(([lon, lat]) => terrainElevation(lon, lat));
  if (elevs.some((v) => !Number.isFinite(v))) throw new Error(`No DEM elevation for way ${way.id}`);
  const startHigh = kind === 'run';
  const firstHigh = elevs[0] >= elevs[elevs.length - 1];
  const reverse = firstHigh !== startHigh;
  const orderedCoords = reverse ? [...coords].reverse() : coords;
  const orderedElevs = reverse ? [...elevs].reverse() : elevs;
  const utm = orderedCoords.map(([lon, lat]) => lonLatToUtm(lon, lat));
  const lengthM = lineLength(utm.map((p) => p[0]), utm.map((p) => p[1]));
  const sim = orderedCoords.map(([lon, lat]) => [roundCoord(lon), roundCoord(lat)]);
  const tags = way.tags ?? {};
  const baseProps = {
    kind,
    osmWayId: way.id,
    name: tags['piste:name'] ?? tags.name ?? (tags['piste:type'] === 'snow_park' ? 'Terrain Park' : null),
    lengthM: round(lengthM, 1),
    startElevation: round(orderedElevs[0], 1),
    endElevation: round(orderedElevs[orderedElevs.length - 1], 1),
    minElevation: round(Math.min(...orderedElevs), 1),
    maxElevation: round(Math.max(...orderedElevs), 1),
  };
  if (kind === 'run') {
    return {
      type: 'Feature',
      id: `run-${way.id}`,
      properties: {
        ...baseProps,
        id: `run-${way.id}`,
        difficulty: difficultyOf(tags),
        ...(tags.gladed === 'yes' ? { gladed: true } : {}),
        ...(tags['piste:type'] === 'snow_park' ? { park: true } : {}),
        ...(/mogul/i.test(tags['piste:grooming'] ?? '') ? { moguls: true } : {}),
        ...(Number(tags.width) > 0 ? { widthM: Number(tags.width) } : {}),
        dropM: round(orderedElevs[0] - orderedElevs[orderedElevs.length - 1], 1),
      },
      geometry: { type: 'LineString', coordinates: sim },
    };
  }
  return {
    type: 'Feature',
    id: `lift-${way.id}`,
    properties: {
      ...baseProps,
      id: `lift-${way.id}`,
      aerialway: tags.aerialway ?? 'unknown',
      riseM: round(orderedElevs[orderedElevs.length - 1] - orderedElevs[0], 1),
    },
    geometry: { type: 'LineString', coordinates: sim },
  };
}

// What is a run, a lift and an area is read as PGMaps' map reads it (its scripts/ski-hills/build_hills.py):
// downhill and snow park pistes; closed ones tagged as areas, glades or parks are areas, not lines.
const PISTES = new Set(['downhill', 'snow_park']);
const LIFTS = new Set(['gondola', 'cable_car', 'mixed_lift', 'chair_lift', 'magic_carpet', 'drag_lift', 't-bar', 'j-bar', 'platter', 'rope_tow']);
const isArea = (way, coords) =>
  coords.length > 3 &&
  way.nodes[0] === way.nodes[way.nodes.length - 1] &&
  (way.tags.area === 'yes' || way.tags.gladed === 'yes' || way.tags['piste:type'] === 'snow_park');
const nameOf = (tags) => (tags['piste:name'] ?? tags.name ?? '').trim() || null;
const mostlyInside = (coords) => {
  const utm = coords.map(([lon, lat]) => lonLatToUtm(lon, lat));
  return 2 * utm.filter(([x, y]) => pointInPolygon(x, y, hillXs, hillYs)).length >= utm.length;
};
const runWays = ways.filter((way) => PISTES.has(way.tags?.['piste:type']) && !isArea(way, wayCoords(way)));
// Unnamed backcountry descents past the boundary are not the hill's runs: they are not patrolled.
// A run is its ways of one name, so a named one is kept whole.
const unnamedPast = new Set(
  runWays
    .filter((way) => !nameOf(way.tags) && way.tags['piste:grooming'] === 'backcountry' && !mostlyInside(wayCoords(way)))
    .map((way) => way.id),
);
for (const way of runWays) {
  if (unnamedPast.has(way.id)) continue;
  const f = makeLineFeature(way, 'run');
  if (f) runsFeatures.push(f);
}
for (const way of ways) {
  if (!LIFTS.has(way.tags?.aerialway)) continue;
  const f = makeLineFeature(way, 'lift');
  if (f) liftsFeatures.push(f);
}

// Glades, parks and open slopes drawn as areas, from closed ways and from multipolygon relations.
const ringsOf = (members, role) => {
  const loose = members
    .filter((m) => m.type === 'way' && (m.role || 'outer') === role && wayById.has(m.ref))
    .map((m) => wayCoords(wayById.get(m.ref)));
  const rings = [];
  while (loose.length) {
    let ring = loose.pop();
    while (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
      const end = ring[ring.length - 1];
      const same = (p) => p[0] === end[0] && p[1] === end[1];
      const k = loose.findIndex((w) => same(w[0]) || same(w[w.length - 1]));
      if (k < 0) {
        ring = [];
        break;
      }
      const [next] = loose.splice(k, 1);
      ring = ring.concat((same(next[0]) ? next : [...next].reverse()).slice(1));
    }
    if (ring.length > 3) rings.push(ring);
  }
  return rings;
};
const wayById = new Map(ways.map((w) => [w.id, w]));
const areaFeatures = [];
const areaFeature = (element, kind, polygons) => {
  const tags = element.tags ?? {};
  return {
    type: 'Feature',
    id: `area-${element.id}`,
    properties: {
      id: `area-${element.id}`,
      osmId: element.id,
      osmType: element.type,
      kind: kind === 'snow_park' ? 'park' : tags.gladed === 'yes' ? 'glade' : 'slope',
      name: nameOf(tags),
      difficulty: difficultyOf(tags),
    },
    geometry: {
      type: 'MultiPolygon',
      coordinates: polygons.map((rings) => rings.map((ring) => ring.map(([lon, lat]) => [roundCoord(lon), roundCoord(lat)]))),
    },
  };
};
for (const way of ways) {
  const coords = wayCoords(way);
  if (PISTES.has(way.tags?.['piste:type']) && isArea(way, coords)) areaFeatures.push(areaFeature(way, way.tags['piste:type'], [[coords]]));
}
for (const relation of osm.elements.filter((el) => el.type === 'relation' && PISTES.has(el.tags?.['piste:type']))) {
  const outers = ringsOf(relation.members ?? [], 'outer');
  const inners = ringsOf(relation.members ?? [], 'inner');
  if (!outers.length) continue;
  const insideRing = (p, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      if (ring[i][1] > p[1] !== ring[j][1] > p[1] && p[0] < ((ring[j][0] - ring[i][0]) * (p[1] - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) inside = !inside;
    }
    return inside;
  };
  areaFeatures.push(areaFeature(relation, relation.tags['piste:type'], outers.map((outer) => [outer, ...inners.filter((hole) => insideRing(hole[0], outer))])));
}

const forestFeatures = [];
for (const way of ways) {
  if (way.tags?.natural !== 'wood') continue;
  const coords = closeRing(wayCoords(way));
  if (coords.length < 4) continue;
  forestFeatures.push({
    type: 'Feature',
    id: `forest-${way.id}`,
    properties: { kind: 'forest', osmWayId: way.id },
    geometry: {
      type: 'Polygon',
      coordinates: [coords.map(([lon, lat]) => [roundCoord(lon), roundCoord(lat)])],
    },
  });
}

const roadFeatures = [];
for (const way of ways) {
  const tags = way.tags ?? {};
  if (!tags.highway) continue;
  const coords = wayCoords(way);
  if (coords.length < 2) continue;
  const local = coords.map(([lon, lat]) => localFromLonLat(lon, lat));
  if (!local.some((p) => p.x >= -25 && p.x <= localWidth + 25 && p.z >= -25 && p.z <= localHeight + 25)) continue;
  roadFeatures.push({
    type: 'Feature',
    id: `road-${way.id}`,
    properties: {
      id: `road-${way.id}`,
      osmWayId: way.id,
      name: tags.name ?? null,
      highway: tags.highway,
      surface: tags.surface ?? null,
    },
    geometry: {
      type: 'LineString',
      coordinates: coords.map(([lon, lat]) => [roundCoord(lon), roundCoord(lat)]),
    },
  });
}

const buildingFeatures = [];
for (const way of ways) {
  const tags = way.tags ?? {};
  if (!tags.building) continue;
  const coords = closeRing(wayCoords(way));
  if (coords.length < 4) continue;
  const local = coords.map(([lon, lat]) => localFromLonLat(lon, lat));
  const xs = local.map((p) => p.x);
  const zs = local.map((p) => p.z);
  if (
    Math.max(...xs) < -5 ||
    Math.min(...xs) > localWidth + 5 ||
    Math.max(...zs) < -5 ||
    Math.min(...zs) > localHeight + 5
  ) {
    continue;
  }
  const levels = Number.parseFloat(tags['building:levels']);
  const heightTag = Number.parseFloat(tags.height);
  let heightM = Number.isFinite(levels) && levels > 0 ? Math.ceil(levels) * 3.1 + 0.8 : 5.2;
  if (Number.isFinite(heightTag) && heightTag > 0) heightM = heightTag;
  heightM = Math.min(60, Math.max(3, heightM));
  buildingFeatures.push({
    type: 'Feature',
    id: `building-${way.id}`,
    properties: {
      id: `building-${way.id}`,
      osmWayId: way.id,
      name: tags.name ?? null,
      building: tags.building,
      heightM: round(heightM, 1),
    },
    geometry: {
      type: 'Polygon',
      coordinates: [coords.map(([lon, lat]) => [roundCoord(lon), roundCoord(lat)])],
    },
  });
}

const boundaryCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'hill-boundary',
      properties: {
        kind: 'boundary',
        name: hillWay.tags?.name ?? 'Ski hill',
        operator: hillWay.tags?.operator ?? null,
        website: hillWay.tags?.website ?? null,
        wikidata: hillWay.tags?.wikidata ?? null,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [hillRing.map(([lon, lat]) => [roundCoord(lon), roundCoord(lat)])],
      },
    },
  ],
};

// ---- summary stats ----

const runsByDifficulty = { easy: 0, intermediate: 0, advanced: 0, expert: 0, other: 0 };
for (const f of runsFeatures) {
  const d = f.properties.difficulty;
  if (DIFFICULTY_ORDER.includes(d)) runsByDifficulty[d]++;
  else runsByDifficulty.other++;
}
const liftsByType = {};
for (const f of liftsFeatures) {
  const t = f.properties.aerialway;
  liftsByType[t] = (liftsByType[t] ?? 0) + 1;
}
const longestRun = runsFeatures.reduce((best, f) => (!best || f.properties.lengthM > best.properties.lengthM ? f : best), null);
const totalPisteM = runsFeatures.reduce((s, f) => s + f.properties.lengthM, 0);
const totalLiftM = liftsFeatures.reduce((s, f) => s + f.properties.lengthM, 0);
const maxLiftRise = liftsFeatures.reduce((m, f) => Math.max(m, f.properties.riseM), 0);

const stats = {
  runs: runsFeatures.length,
  runsByDifficulty,
  lifts: liftsFeatures.length,
  liftsByType,
  totalPisteM: round(totalPisteM, 1),
  totalPisteKm: round(totalPisteM / 1000, 2),
  totalLiftM: round(totalLiftM, 1),
  longestRunM: longestRun ? longestRun.properties.lengthM : 0,
  longestRunOsmWayId: longestRun ? longestRun.properties.osmWayId : null,
  maxLiftRiseM: round(maxLiftRise, 1),
  verticalDropM: terrainStats.reliefM,
  summitElevation: terrainStats.maxElevation,
  baseElevation: terrainStats.minElevation,
  areaHa: terrainStats.areaHa,
  areaAcres: terrainStats.areaAcres,
};

// A ski map image only when the config names one, with its credit, and the image is there
// (git ignores it: README, "Music and ski map images").
const skimapConfig =
  config.skimap && existsSync(path.join(outDir, config.skimap.image)) ? config.skimap : undefined;

// The config's facts first, then the boundary way's tags.
const fact = (key) => config[key] ?? hillWay.tags?.[key] ?? null;

const hillJson = {
  format: 1,
  id: config.id,
  name: fact('name') ?? config.id,
  shortName: config.shortName ?? fact('name') ?? config.id,
  region: config.region ?? null,
  operator: fact('operator'),
  website: fact('website'),
  wikidata: fact('wikidata'),
  center: { lon: roundCoord(centerLon), lat: roundCoord(centerLat) },
  terrain: {
    file: 'terrain.bin',
    width,
    height,
    encoding: 'int16-decimetres',
    baseElevation,
    pixelSize: PIXEL_M,
    utm: { zone: UTM_ZONE, northern: UTM_NORTHERN, west: westEasting, north: northNorthing },
    bounds: geographicBounds,
    stats: terrainStats,
  },
  boundary: { file: 'boundary.geojson', ...(extent ? { approximate: true } : {}) },
  forest: { file: 'forest.geojson', ...(config.forest?.zone ? { zone: config.forest.zone } : {}) },
  buildings: { file: 'buildings.geojson' },
  roads: { file: 'roads.geojson' },
  runs: { file: 'runs.geojson' },
  lifts: { file: 'lifts.geojson' },
  ...(areaFeatures.length ? { areas: { file: 'areas.geojson' } } : {}),
  skimap: skimapConfig,
  stats,
  attribution: config.attribution,
  sources: {
    osm: config.osm.source,
    dem: config.dem.source,
  },
};

await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, 'hill.json'), JSON.stringify(hillJson, null, 2) + '\n');
await fs.writeFile(path.join(outDir, 'terrain.bin'), bin);
await fs.writeFile(
  path.join(outDir, 'runs.geojson'),
  JSON.stringify(pisteCollection(runsFeatures, ways, wayCoords, boundaryCollection.features[0].geometry.coordinates[0])) + '\n',
);
await fs.writeFile(
  path.join(outDir, 'lifts.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: liftsFeatures }) + '\n',
);
if (areaFeatures.length) {
  await fs.writeFile(path.join(outDir, 'areas.geojson'), JSON.stringify({ type: 'FeatureCollection', features: areaFeatures }) + '\n');
}
await fs.writeFile(path.join(outDir, 'boundary.geojson'), JSON.stringify(boundaryCollection) + '\n');
await fs.writeFile(
  path.join(outDir, 'forest.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: forestFeatures }) + '\n',
);
await fs.writeFile(
  path.join(outDir, 'buildings.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: buildingFeatures }) + '\n',
);
await fs.writeFile(
  path.join(outDir, 'roads.geojson'),
  JSON.stringify({ type: 'FeatureCollection', features: roadFeatures }) + '\n',
);

console.log(`Wrote ${outDir}`);
console.log(`terrain ${width} x ${height} @ ${PIXEL_M} m (${localWidth} x ${localHeight} m), ` +
  `elevation ${terrainStats.minElevation}–${terrainStats.maxElevation} m (relief ${terrainStats.reliefM} m)`);
console.log(`hill area ${terrainStats.areaHa} ha (${terrainStats.areaAcres} acres), mean slope ${terrainStats.meanSlopeDeg}°`);
console.log(`runs ${stats.runs} (${JSON.stringify(runsByDifficulty)}), ${stats.totalPisteKm} km; ` +
  `lifts ${stats.lifts} (${JSON.stringify(liftsByType)})`);
console.log(`buildings ${buildingFeatures.length}, roads ${roadFeatures.length}`);
console.log(`terrain.bin ${bin.length} bytes; center ${centerLat.toFixed(6)}, ${centerLon.toFixed(6)}`);
