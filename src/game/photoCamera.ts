/** The photograph's camera: round a place, near or far, with a lens to choose. Numbers only. */

import type { Point3 } from './rideRenderer';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** How far from the rider the camera's place may be moved, metres. */
const ROAM_M = 80;
export const PHOTO_LENS = { least: 12, most: 90 } as const;

export class PhotoCamera {
  readonly centre: Point3;
  private readonly home: Point3;
  yaw: number;
  pitch: number;
  away: number;
  fovDegrees: number;

  /** Opens on the view there was: round the rider's chest, from where the camera stood. */
  constructor(rider: Point3, eye: Point3, fovDegrees: number) {
    this.home = { x: rider.x, y: rider.y + 1, z: rider.z };
    this.centre = { ...this.home };
    const dx = eye.x - this.home.x;
    const dy = eye.y - this.home.y;
    const dz = eye.z - this.home.z;
    const flat = Math.hypot(dx, dz);
    this.away = Math.max(1.6, Math.hypot(flat, dy));
    this.yaw = flat > 0.8 ? Math.atan2(dx, dz) : Math.PI;
    this.pitch = flat > 0.8 ? Math.atan2(dy, flat) : 0.15;
    this.fovDegrees = fovDegrees;
  }

  turn(dx: number, dy: number): void {
    // A long lens turns finer.
    const rate = 0.005 * clamp(this.fovDegrees / 58, 0.35, 1.2);
    this.yaw -= dx * rate;
    this.pitch = clamp(this.pitch + dy * rate, -0.45, 1.5);
  }

  closer(factor: number): void {
    this.away = clamp(this.away * factor, 1, 140);
  }

  lens(degrees: number): void {
    this.fovDegrees = clamp(degrees, PHOTO_LENS.least, PHOTO_LENS.most);
  }

  /** Moves the place looked at: right and forward as the camera sees them, and up, metres. */
  move(right: number, forward: number, up: number): void {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const { centre, home } = this;
    centre.x = clamp(centre.x + cos * right - sin * forward, home.x - ROAM_M, home.x + ROAM_M);
    centre.z = clamp(centre.z - sin * right - cos * forward, home.z - ROAM_M, home.z + ROAM_M);
    centre.y = clamp(centre.y + up, home.y - ROAM_M, home.y + ROAM_M);
  }

  /** Where it looks from, never under the snow. */
  view(snowAt: (x: number, z: number) => number): { eye: Point3; target: Point3 } {
    const { centre, yaw, pitch, away } = this;
    const flat = Math.cos(pitch) * away;
    const eye = { x: centre.x + Math.sin(yaw) * flat, y: centre.y + Math.sin(pitch) * away, z: centre.z + Math.cos(yaw) * flat };
    eye.y = Math.max(eye.y, snowAt(eye.x, eye.z) + 0.25);
    return { eye, target: { ...centre } };
  }
}
