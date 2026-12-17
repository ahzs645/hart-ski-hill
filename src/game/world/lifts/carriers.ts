/**
 * Where each chair, cabin and bar is drawn at a moment, as 4 × 4 matrices (column-major, as three.js has them), and the
 * ride's own picture of them. Another engine draws the same from `LiftCarriers` (`rideParts.ts`).
 */

import * as THREE from 'three';
import type { Point3, RideViewpoint } from '../../rideRenderer';
import type { Carrier, LiftLine } from './liftLine';
import { BAR_PIVOT, BAR_UP, cabin, chair, DRUM_Y, farChair, riddenBar, riddenChair, safetyBar, TEE_M, towBar } from './models';
import { painted } from './shapes';

/** Writes the frame of something hung from a rope: `y` up but for its rocking, `z` the way it goes. */
export function hang(c: Carrier, out: Float32Array | number[], at = 0): void {
  const [s, k] = [Math.sin(c.heading), Math.cos(c.heading)];
  // Rocking forward carries what hangs under the grip the way it goes.
  const [a, b] = [Math.sin(c.swing), Math.cos(c.swing)];
  const m = [k, 0, -s, 0, -s * a, b, -k * a, 0, s * b, a, k * b, 0, c.x, c.y, c.z, 1];
  for (let i = 0; i < 16; i++) out[at + i] = m[i];
}

/** The handle's top beside a towed rider, from their feet: to their right, held in that hand, its bar behind the legs. */
const HELD = { left: -0.3, up: 0.62 + TEE_M, ahead: -0.2 };

/**
 * The frames of what carries the rider, in the order of `riddenModels`: a chair and its bar, or a tow bar's drum, its
 * cord stretched to the rider's hand, and the T.
 */
export function riddenFrames(line: LiftLine, view: RideViewpoint, at: Carrier): THREE.Matrix4[] {
  const { seat, rider, clock = 0 } = view;
  if (!seat || seat.carrier < 0) return [];
  const grip = new THREE.Matrix4();
  hang(line.carrier(seat.carrier, clock, at), grip.elements);
  if (seat.kind === 'chair') {
    const bar = new THREE.Matrix4().makeRotationX(BAR_UP * (1 - seat.bar)).setPosition(...BAR_PIVOT);
    return [grip, bar.premultiply(grip)];
  }
  const [s, k] = [Math.sin(at.heading), Math.cos(at.heading)];
  const top = new THREE.Vector3(rider.x + k * HELD.left + s * HELD.ahead, rider.y + HELD.up, rider.z - s * HELD.left + k * HELD.ahead);
  const from = new THREE.Vector3(0, DRUM_Y, 0).applyMatrix4(grip);
  const way = top.clone().sub(from);
  const side = new THREE.Vector3(k, 0, -s);
  const over = way.clone().cross(side).normalize();
  const cord = new THREE.Matrix4().makeBasis(side.crossVectors(over, way).normalize(), over, way).setPosition(from);
  return [grip, cord, new THREE.Matrix4().makeRotationY(at.heading).setPosition(top)];
}

export function riddenModels(line: LiftLine): THREE.BufferGeometry[] {
  if (line.kind === 'chair') return [riddenChair(line.seats), safetyBar(line.seats)];
  const { drum, cord, tee } = riddenBar();
  return [drum, cord, tee];
}

/** What hangs from a lift's rope, and whether two lifts hang the same. */
export function modelOf(line: LiftLine, index: number): { key: string; near: () => THREE.BufferGeometry; far: () => THREE.BufferGeometry } {
  if (line.kind === 'gondola') {
    const colour = index % 2 === 0 ? 0 : 1;
    return { key: `cabin-${colour}`, near: () => cabin(colour), far: () => cabin(colour, true) };
  }
  if (line.kind === 'chair') return { key: `chair-${line.seats}`, near: () => chair(line.seats), far: () => farChair(line.seats) };
  return { key: 'tow', near: towBar, far: towBar };
}

/** Carriers this near are drawn in full and cast shadows; past it a few faces do. */
const NEAR_M = 160;

/** The ride's own picture of everything that moves along the lifts. */
export class MovingLifts {
  readonly group = new THREE.Group();
  private readonly lines: { line: LiftLine; index: number; near: THREE.InstancedMesh; far: THREE.InstancedMesh }[];
  private readonly material = painted(0.55);
  private ridden: { lift: number; parts: THREE.Mesh[] } | null = null;
  private readonly at = {} as Carrier;

  constructor(private readonly lifts: readonly LiftLine[]) {
    this.group.name = 'moving-lifts';
    const made = new Map<string, { near: THREE.BufferGeometry; far: THREE.BufferGeometry }>();
    this.lines = lifts.flatMap((line, index) => {
      if (line.carriers === 0) return [];
      const model = modelOf(line, index);
      const geometry = made.get(model.key) ?? { near: model.near(), far: model.far() };
      made.set(model.key, geometry);
      const instanced = (shape: THREE.BufferGeometry) => {
        const mesh = new THREE.InstancedMesh(shape, this.material, line.carriers);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        // Which are in sight is worked out below; the mesh's own sphere is of where they were.
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.group.add(mesh);
        return mesh;
      };
      const near = instanced(geometry.near);
      near.castShadow = near.receiveShadow = true;
      return [{ line, index, near, far: instanced(geometry.far) }];
    });
  }

  update(view: RideViewpoint): void {
    const { eye, target, seat, clock = 0 } = view;
    const ahead = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
    for (const { line, index, near, far } of this.lines) {
      near.count = far.count = 0;
      const ridden = seat && seat.lift === index && (seat.kind === 'chair' || seat.kind === 'tow') ? seat.carrier : -1;
      for (let i = 0; i < line.carriers; i++) {
        if (i === ridden) continue;
        const c = line.carrier(i, clock, this.at);
        const away = Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z);
        const mesh = away < NEAR_M ? near : far;
        if (mesh === far && behind(c, eye, ahead)) continue;
        hang(c, mesh.instanceMatrix.array as Float32Array, mesh.count++ * 16);
      }
      for (const mesh of [near, far]) {
        mesh.visible = mesh.count > 0;
        if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
      }
    }
    this.showRidden(view);
  }

  private showRidden(view: RideViewpoint): void {
    const { seat } = view;
    const on = seat && seat.carrier >= 0 && seat.kind !== 'cabin' ? seat.lift : -1;
    if (this.ridden && this.ridden.lift !== on) {
      for (const part of this.ridden.parts) {
        part.removeFromParent();
        part.geometry.dispose();
      }
      this.ridden = null;
    }
    if (on < 0) return;
    this.ridden ??= {
      lift: on,
      parts: riddenModels(this.lifts[on]).map((geometry) => {
        const part = new THREE.Mesh(geometry, this.material);
        part.matrixAutoUpdate = false;
        part.castShadow = part.receiveShadow = true;
        this.group.add(part);
        return part;
      }),
    };
    riddenFrames(this.lifts[on], view, this.at).forEach((frame, i) => this.ridden!.parts[i].matrix.copy(frame));
  }
}

const behind = (c: Carrier, eye: Point3, ahead: Point3) =>
  (c.x - eye.x) * ahead.x + (c.y - eye.y) * ahead.y + (c.z - eye.z) * ahead.z < 0;
