/**
 * Where each chair, cabin and bar is drawn at a moment, as 4 × 4 matrices (column-major, as three.js has them), and the
 * ride's own picture of them. Another engine draws the same from `LiftCarriers` (`rideParts.ts`).
 */

import * as THREE from 'three';
import type { Point3, RideDress, RideViewpoint, RideWorld } from '../../rideRenderer';
import type { TowedPerson } from '../others';
import type { Carrier, LiftLine } from './liftLine';
import { BAR_PIVOT, BAR_UP, cabin, cabinGlass, cabinGlow, cabinLook, chair, DRUM_Y, farChair, riddenBar, riddenChair, safetyBar, TEE_M, towBar } from './models';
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

/** The same for a bar another person holds. */
export const heldFrames = (line: LiftLine, view: RideViewpoint, { lift, carrier, rider }: TowedPerson, at: Carrier): THREE.Matrix4[] =>
  riddenFrames(line, { ...view, rider, seat: { kind: 'tow', lift, carrier, bar: 0 } }, at);

export function riddenModels(line: LiftLine): THREE.BufferGeometry[] {
  if (line.kind === 'chair') return [riddenChair(line.seats), safetyBar(line.seats)];
  const { drum, cord, tee } = riddenBar();
  return [drum, cord, tee];
}

type Made = () => THREE.BufferGeometry;

/** What hangs from a lift's rope, and whether two lifts hang the same. A cabin has windows, and is lit by night. */
export function modelOf(
  line: LiftLine,
  index: number,
  dress: Pick<RideDress, 'cabin' | 'cabinPaint'>,
): { key: string; near: Made; far: Made; glass?: Made; glow?: { near: Made; far: Made } } {
  if (line.kind === 'gondola') {
    const look = cabinLook(index, dress);
    return {
      key: `cabin-${look.design}-${look.paint}`,
      near: () => cabin(look),
      far: () => cabin(look, true),
      glass: () => cabinGlass(look),
      glow: { near: () => cabinGlow(look), far: () => cabinGlow(look, true) },
    };
  }
  if (line.kind === 'chair') return { key: `chair-${line.seats}`, near: () => chair(line.seats), far: () => farChair(line.seats) };
  return { key: 'tow', near: towBar, far: towBar };
}

/** The most bars drawn in other people's hands at once. */
export const MOST_HELD = 24;
/** Carriers this near are drawn in full and cast shadows; past it a few faces do. */
const NEAR_M = 160;

/** One lift's carriers: a mesh for the near ones and one for the far, and what goes with each cabin. */
interface Hung {
  line: LiftLine;
  index: number;
  near: THREE.InstancedMesh;
  far: THREE.InstancedMesh;
  /** The windows of the near ones; what is lit by night of the near and the far. Each shares its cabins' places. */
  glass?: THREE.InstancedMesh;
  glow?: { near: THREE.InstancedMesh; far: THREE.InstancedMesh };
}

/** The ride's own picture of everything that moves along the lifts. */
export class MovingLifts {
  readonly group = new THREE.Group();
  /** Whether the cabins are lit. */
  lit = false;
  private lines: Hung[] = [];
  private readonly material = painted(0.55);
  private readonly glass = new THREE.MeshStandardMaterial({ color: '#9fb8c6', roughness: 0.12, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
  private ridden: { lift: number; parts: THREE.Mesh[] } | null = null;
  /** The bars other people hold: every drum, every cord and every T. */
  private readonly held: THREE.InstancedMesh[] = [];
  private readonly at = {} as Carrier;

  /** `glow`: the material of what is lit by night. */
  constructor(private readonly world: Pick<RideWorld, 'lifts' | 'dress'>, private readonly glowing: THREE.Material) {
    this.group.name = 'moving-lifts';
    this.build();
  }

  /** Hangs the lifts as the world is dressed now. */
  build(): void {
    for (const { near, far, glass, glow } of this.lines)
      for (const mesh of [near, far, glass, glow?.near, glow?.far]) {
        mesh?.removeFromParent();
        mesh?.geometry.dispose();
        mesh?.dispose();
      }
    type Shapes = { near: THREE.BufferGeometry; far: THREE.BufferGeometry; glass?: THREE.BufferGeometry; glow?: { near: THREE.BufferGeometry; far: THREE.BufferGeometry } };
    const made = new Map<string, Shapes>();
    this.lines = this.world.lifts.flatMap((line, index): Hung[] => {
      if (line.carriers === 0) return [];
      const model = modelOf(line, index, this.world.dress);
      const shapes: Shapes = made.get(model.key) ?? {
        near: model.near(),
        far: model.far(),
        glass: model.glass?.(),
        glow: model.glow && { near: model.glow.near(), far: model.glow.far() },
      };
      made.set(model.key, shapes);
      const instanced = (shape: THREE.BufferGeometry, material: THREE.Material = this.material, of?: THREE.InstancedMesh) => {
        const mesh = new THREE.InstancedMesh(shape, material, line.carriers);
        if (of) mesh.instanceMatrix = of.instanceMatrix;
        else mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        // Which are in sight is worked out below; the mesh's own sphere is of where they were.
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.group.add(mesh);
        return mesh;
      };
      const near = instanced(shapes.near);
      near.castShadow = near.receiveShadow = true;
      const far = instanced(shapes.far);
      return [
        {
          line,
          index,
          near,
          far,
          glass: shapes.glass && instanced(shapes.glass, this.glass, near),
          glow: shapes.glow && { near: instanced(shapes.glow.near, this.glowing, near), far: instanced(shapes.glow.far, this.glowing, far) },
        },
      ];
    });
  }

  /** `towed`: the other people on tow bars. */
  update(view: RideViewpoint, towed: readonly TowedPerson[] = []): void {
    const { eye, target, seat, clock = 0 } = view;
    const ahead = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
    for (const { line, index, near, far, glass, glow } of this.lines) {
      near.count = far.count = 0;
      const ridden = seat && seat.lift === index && (seat.kind === 'chair' || seat.kind === 'tow') ? seat.carrier : -1;
      for (let i = 0; i < line.carriers; i++) {
        if (i === ridden || towed.some((one) => one.lift === index && one.carrier === i)) continue;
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
      for (const [mesh, as, shown] of [[glass, near, true], [glow?.near, near, this.lit], [glow?.far, far, this.lit]] as const) {
        if (!mesh) continue;
        mesh.count = as.count;
        mesh.visible = shown && as.visible;
      }
    }
    this.showRidden(view);
    this.showHeld(view, towed);
  }

  private showHeld(view: RideViewpoint, towed: readonly TowedPerson[]): void {
    if (towed.length && !this.held.length)
      for (const geometry of Object.values(riddenBar())) {
        const mesh = new THREE.InstancedMesh(geometry, this.material, MOST_HELD);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        this.held.push(mesh);
        this.group.add(mesh);
      }
    const shown = towed.slice(0, MOST_HELD);
    this.held.forEach((mesh) => {
      mesh.count = shown.length;
      mesh.visible = shown.length > 0;
      mesh.instanceMatrix.needsUpdate = true;
    });
    shown.forEach((one, n) => heldFrames(this.world.lifts[one.lift], view, one, this.at).forEach((frame, i) => this.held[i].setMatrixAt(n, frame)));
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
      parts: riddenModels(this.world.lifts[on]).map((geometry) => {
        const part = new THREE.Mesh(geometry, this.material);
        part.matrixAutoUpdate = false;
        part.castShadow = part.receiveShadow = true;
        this.group.add(part);
        return part;
      }),
    };
    riddenFrames(this.world.lifts[on], view, this.at).forEach((frame, i) => this.ridden!.parts[i].matrix.copy(frame));
  }
}

const behind = (c: Carrier, eye: Point3, ahead: Point3) =>
  (c.x - eye.x) * ahead.x + (c.y - eye.y) * ahead.y + (c.z - eye.z) * ahead.z < 0;
