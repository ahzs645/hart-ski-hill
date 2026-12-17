/**
 * The light and air of the ride's own picture, worked out from `RideConditions`: where the sun is and its colour, the
 * sky's light, the colours of the sky dome and the haze, how strong the sun is through cloud, and how far the haze
 * reaches. The sky, the snow, the haze pass and the lights all hold these very objects, so a change of conditions
 * reaches them all at the next picture without building anything again.
 *
 * Under the ride's own conditions (`RIDE_CONDITIONS`) every value is the one the ride always had.
 */

import * as THREE from 'three';
import type { RideConditions } from '../rideRenderer';
import { PALETTE, SUN_DIR } from './light';

type Sky = { zenith: string; mid: string; horizon: string; haze: string };

/** The sky dome's colours for a sun at each height, from night to a high sun; the morning row is the ride's own. */
const SKIES: ReadonlyArray<{ at: number; sky: Sky }> = [
  { at: -12, sky: { zenith: '#03050c', mid: '#070b18', horizon: '#0e1528', haze: '#0b1121' } },
  { at: -3, sky: { zenith: '#232a55', mid: '#6b5a8a', horizon: '#e58a62', haze: '#9a7690' } },
  { at: 8, sky: { zenith: PALETTE.zenith, mid: PALETTE.mid, horizon: PALETTE.horizon, haze: PALETTE.haze } },
  { at: 22, sky: { zenith: '#4f86cf', mid: '#9fc2ea', horizon: '#dce8f3', haze: '#cfdbe8' } },
];
/** A clouded sky's colours, by day; they dim with the light. */
const OVERCAST: Sky = { zenith: '#9ca2ac', mid: '#b4b9c2', horizon: '#c7cbd2', haze: '#c2c6cd' };

const SUN_INTENSITY = 5.2;
const SKY_INTENSITY = 1.75;
/** Metres of haze for each km of visibility: 12 km is the 3 km the ride always had (Koschmieder gives 256). */
const HAZE_M_PER_KM = 250;

const smooth = THREE.MathUtils.smoothstep;
const key = (c: RideConditions) => JSON.stringify(c);

export class Atmosphere {
  /** Unit vector towards the sun: x east, y up, z south. */
  readonly sunDir = SUN_DIR.clone();
  readonly sunColor = new THREE.Color(PALETTE.sun);
  readonly skyLight = new THREE.Color(PALETTE.skyLight);
  readonly groundLight = new THREE.Color(PALETTE.groundLight);
  readonly zenith = new THREE.Color(PALETTE.zenith);
  readonly mid = new THREE.Color(PALETTE.mid);
  readonly horizon = new THREE.Color(PALETTE.horizon);
  readonly haze = new THREE.Color(PALETTE.haze);
  /** Shared shader uniforms: how much the sun's disc and glow show, cloud over the sky, daylight, haze reach. */
  readonly uniforms = {
    uSunShow: { value: 1 },
    uCloud: { value: 0 },
    uDay: { value: 1 },
    uHazeM: { value: 3000 },
  };
  sunIntensity = SUN_INTENSITY;
  skyIntensity = SKY_INTENSITY;
  weather: RideConditions['weather'] = 'clear';
  private applied = '';

  /** Works everything out for `conditions`; false when nothing changed. */
  set(conditions: RideConditions): boolean {
    const next = key(conditions);
    if (next === this.applied) return false;
    this.applied = next;
    const { azimuthDegrees, elevationDegrees: el } = conditions.sun;
    const az = THREE.MathUtils.degToRad(azimuthDegrees);
    const up = THREE.MathUtils.degToRad(el);
    this.sunDir.set(Math.sin(az) * Math.cos(up), Math.sin(up), -Math.cos(az) * Math.cos(up)).normalize();
    const cloud = THREE.MathUtils.clamp(conditions.weather === 'clear' ? conditions.cloudCover : 1, 0, 1);
    this.weather = conditions.weather;

    this.sunColor.setRGB(...conditions.sunColour);
    this.skyLight.setRGB(...conditions.skyColour);
    // The snow's light from below follows the sky's, from the ride's own.
    const ownSky = new THREE.Color(PALETTE.skyLight);
    const ground = new THREE.Color(PALETTE.groundLight);
    this.groundLight.setRGB(
      ground.r * Math.min(1.6, this.skyLight.r / ownSky.r),
      ground.g * Math.min(1.6, this.skyLight.g / ownSky.g),
      ground.b * Math.min(1.6, this.skyLight.b / ownSky.b),
    );
    const day = smooth(el, -12, 2);
    this.sunIntensity = SUN_INTENSITY * smooth(el, -1, 3) * (1 - 0.92 * cloud);
    this.skyIntensity = SKY_INTENSITY * (0.12 + 0.88 * day) * (1 + 0.35 * cloud);

    // The dome: between the two nearest heights, then greyed by cloud as the light allows.
    let lower = SKIES[0];
    let upper = SKIES[SKIES.length - 1];
    for (let i = 0; i < SKIES.length - 1; i++) {
      if (el >= SKIES[i].at && el <= SKIES[i + 1].at) {
        lower = SKIES[i];
        upper = SKIES[i + 1];
        break;
      }
    }
    const t = el <= SKIES[0].at ? 0 : el >= SKIES[SKIES.length - 1].at ? 1 : (el - lower.at) / (upper.at - lower.at);
    const greyBy = cloud * 0.85;
    const dim = 0.2 + 0.8 * day;
    for (const name of ['zenith', 'mid', 'horizon', 'haze'] as const) {
      const c = this[name];
      c.lerpColors(new THREE.Color(lower.sky[name]), new THREE.Color(upper.sky[name]), t === 1 ? 1 : t);
      if (t === 1) c.set(upper.sky[name]);
      if (t === 0) c.set(lower.sky[name]);
      if (greyBy > 0) c.lerp(new THREE.Color(OVERCAST[name]).multiplyScalar(dim), greyBy);
    }
    this.uniforms.uSunShow.value = smooth(el, -2, 1) * (1 - cloud);
    this.uniforms.uCloud.value = cloud;
    this.uniforms.uDay.value = day;
    this.uniforms.uHazeM.value = Math.max(50, conditions.visibilityKm * HAZE_M_PER_KM);
    return true;
  }
}
