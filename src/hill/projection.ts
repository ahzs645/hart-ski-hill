/**
 * WGS84 <-> UTM projection and the local hill plane (metres east/south from the
 * terrain grid's north-west corner). Matches scripts/build-hart-data.mjs.
 */

import type { LonLat, Vec2 } from './types';

const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_K0 = 0.9996;
const E2 = WGS84_F * (2 - WGS84_F);
const EP2 = E2 / (1 - E2);
const FALSE_NORTHING_SOUTH = 10_000_000;

export function lngLatToUtm(
  lon: number,
  lat: number,
  zone: number,
  northern = true,
): [easting: number, northing: number] {
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;
  const lam0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);
  const N = WGS84_A / Math.sqrt(1 - E2 * sinPhi * sinPhi);
  const T = tanPhi * tanPhi;
  const C = EP2 * cosPhi * cosPhi;
  const A = cosPhi * (lam - lam0);
  const M =
    WGS84_A *
    ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * phi -
      ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * E2 ** 3) / 3072) * Math.sin(6 * phi));
  const easting =
    WGS84_K0 *
      N *
      (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * EP2) * A ** 5) / 120) +
    500000;
  let northing =
    WGS84_K0 *
    (M +
      N *
        tanPhi *
        (A ** 2 / 2 +
          ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 +
          ((61 - 58 * T + T ** 2 + 600 * C - 330 * EP2) * A ** 6) / 720));
  if (!northern) northing += FALSE_NORTHING_SOUTH;
  return [easting, northing];
}

export function utmToLngLat(
  easting: number,
  northing: number,
  zone: number,
  northern = true,
): [lon: number, lat: number] {
  const x = easting - 500000;
  const y = northern ? northing : northing - FALSE_NORTHING_SOUTH;
  const M = y / WGS84_K0;
  const mu = M / (WGS84_A * (1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const sin1 = Math.sin(phi1);
  const cos1 = Math.cos(phi1);
  const tan1 = Math.tan(phi1);
  const C1 = EP2 * cos1 * cos1;
  const T1 = tan1 * tan1;
  const N1 = WGS84_A / Math.sqrt(1 - E2 * sin1 * sin1);
  const R1 = (WGS84_A * (1 - E2)) / (1 - E2 * sin1 * sin1) ** 1.5;
  const D = x / (N1 * WGS84_K0);
  const lat =
    phi1 -
    ((N1 * tan1) / R1) *
      (D ** 2 / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * EP2) * D ** 4) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * EP2 - 3 * C1 ** 2) * D ** 6) / 720);
  const lon0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const lon =
    lon0 +
    (D -
      ((1 + 2 * T1 + C1) * D ** 3) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * EP2 + 24 * T1 ** 2) * D ** 5) / 120) /
      cos1;
  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

export interface UtmOrigin {
  zone: number;
  northern: boolean;
  west: number;
  north: number;
}

/** Projects lon/lat onto the hill's local metric plane. */
export class HillProjection {
  constructor(readonly origin: UtmOrigin) {}

  toLocal(lon: number, lat: number): Vec2 {
    const [easting, northing] = lngLatToUtm(lon, lat, this.origin.zone, this.origin.northern);
    return { x: easting - this.origin.west, z: this.origin.north - northing };
  }

  toLngLat(x: number, z: number): LonLat {
    const [lon, lat] = utmToLngLat(
      this.origin.west + x,
      this.origin.north - z,
      this.origin.zone,
      this.origin.northern,
    );
    return { lon, lat };
  }
}
