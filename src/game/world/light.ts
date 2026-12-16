/**
 * The ride's one light: a low morning sun. Its height (8°) is that of an hour after
 * sunrise in April; its bearing is not. A ski-season sun never gets this far north at
 * Hart (about 70° in mid-April), but most runs head north-east, and riding into the
 * light is what shows the snow.
 */

import * as THREE from 'three';

const ELEVATION = THREE.MathUtils.degToRad(8);
const AZIMUTH = THREE.MathUtils.degToRad(50);

/** Unit vector towards the sun (x east, y up, z south). */
export const SUN_DIR = new THREE.Vector3(
  Math.sin(AZIMUTH) * Math.cos(ELEVATION),
  Math.sin(ELEVATION),
  -Math.cos(AZIMUTH) * Math.cos(ELEVATION),
);

export const PALETTE = {
  sun: '#ffc393',
  skyLight: '#c3b4ea',
  groundLight: '#f0cfc8',
  zenith: '#8f90c8',
  mid: '#dba6b4',
  horizon: '#ffc398',
  haze: '#e3bcc4',
} as const;

const SHADOW_REACH_M = 130;

export class RideLight {
  readonly sun: THREE.DirectionalLight;
  private readonly texelM: number;

  constructor(scene: THREE.Scene, shadowMapSize: number) {
    scene.add(new THREE.HemisphereLight(PALETTE.skyLight, PALETTE.groundLight, 1.75));
    const sun = new THREE.DirectionalLight(PALETTE.sun, 5.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    const box = sun.shadow.camera;
    box.left = box.bottom = -SHADOW_REACH_M;
    box.right = box.top = SHADOW_REACH_M;
    box.near = 10;
    box.far = 900;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.12;
    this.texelM = (SHADOW_REACH_M * 2) / shadowMapSize;
    this.sun = sun;
    scene.add(sun, sun.target);
  }

  /** Keeps the shadow box on the rider, in whole texels so edges do not crawl. */
  follow(x: number, y: number, z: number): void {
    const step = this.texelM * 8;
    const target = this.sun.target.position;
    target.set(Math.round(x / step) * step, Math.round(y / step) * step, Math.round(z / step) * step);
    this.sun.position.copy(target).addScaledVector(SUN_DIR, 450);
    this.sun.target.updateMatrixWorld();
  }
}

/** How far from the rider real-time shadows give way to the baked ones. */
export const SHADOW_FADE = { from: SHADOW_REACH_M * 0.72, to: SHADOW_REACH_M * 0.95 };
