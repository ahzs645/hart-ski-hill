/**
 * The rider: a jointed figure posed from a few numbers. Feet stay on the board or
 * skis and hands reach for targets; knees and elbows are solved between them.
 *
 * Frame: z along the direction of travel, y away from the snow, -x to the right.
 */

import * as THREE from 'three';
import { SLIDE_ANGLE } from './riding';

export type Gear = 'board' | 'skis';

export interface RiderState {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Unit normal of the snow under the rider. */
  normal: THREE.Vector3;
  speed: number;
  climb: number;
  /** -1 left to 1 right. */
  lean: number;
  tuck: number;
  windup: number;
  /** Gear turned across the travel, as in `Riding`. */
  slide: number;
  plough: number;
  /** Tail first. */
  backwards: boolean;
  /** Turn in the air, on a rail or part-way through a half turn, radians. */
  spin: number;
  /** 0 to 1 through a push along the flat. */
  push: number;
  fallen: boolean;
  grounded: boolean;
  grabbing: boolean;
  wing: boolean;
  suit: boolean;
  lying: boolean;
  onLift: boolean;
}

const THIGH = 0.43;
const SHIN = 0.43;
const UPPER_ARM = 0.28;
const FOREARM = 0.27;
const SPINE = 0.5;

const UP = new THREE.Vector3(0, 1, 0);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/**
 * Where a two-part limb bends: the joint between `root` and `target`, pushed
 * towards `pole`. Pulls `target` in when it is out of reach.
 */
export function solveJoint(root: THREE.Vector3, target: THREE.Vector3, a: number, b: number, pole: THREE.Vector3): THREE.Vector3 {
  const along = target.clone().sub(root);
  const reach = Math.min(Math.max(along.length(), Math.abs(a - b) + 1e-3), a + b - 1e-3);
  along.normalize();
  target.copy(root).addScaledVector(along, reach);
  const t = (a * a - b * b + reach * reach) / (2 * reach);
  const out = pole.clone().addScaledVector(along, -pole.dot(along));
  if (out.lengthSq() < 1e-8) out.set(along.y, -along.x, 0);
  out.normalize();
  return root.clone().addScaledVector(along, t).addScaledVector(out, Math.sqrt(Math.max(0, a * a - t * t)));
}

const cloth = (color: string, roughness = 0.82) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });

/** A tapered limb from (0,0,0) to (0,length,0), with rounded ends. */
function limb(r0: number, r1: number, length: number, material: THREE.Material): THREE.Mesh {
  const profile: THREE.Vector2[] = [];
  for (let i = 0; i <= 6; i++) {
    const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2);
    profile.push(new THREE.Vector2(Math.cos(a) * r0, Math.sin(a) * r0));
  }
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2);
    profile.push(new THREE.Vector2(Math.max(0, Math.cos(a)) * r1, length + Math.sin(a) * r1));
  }
  return new THREE.Mesh(new THREE.LatheGeometry(profile, 18), material);
}

function boardShape(halfLength: number, halfWidth: number, waist: number, tail: number): THREE.BufferGeometry {
  const rows = 34;
  const cols = 8;
  const thick = 0.016;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const top of [1, 0]) {
    for (let r = 0; r <= rows; r++) {
      const t = (r / rows) * 2 - 1;
      const end = t > 0 ? 1 : tail;
      const round = Math.sqrt(Math.max(0, 1 - Math.max(0, (Math.abs(t) - 0.82) / 0.18) ** 2));
      const w = (halfWidth * (1 - waist * (1 - t * t))) * round;
      const rise = Math.max(0, Math.abs(t) - 0.74) ** 2 * 2.1 * end * (halfLength / 0.8);
      for (let c = 0; c <= cols; c++) {
        const s = (c / cols) * 2 - 1;
        positions.push(s * w, rise + top * thick, t * halfLength);
        if (r === 0 || c === 0) continue;
        const d = (top ? 0 : (rows + 1) * (cols + 1)) + r * (cols + 1) + c;
        const quad = [d - cols - 2, d - 1, d - cols - 1, d - cols - 1, d - 1, d];
        indices.push(...(top ? quad : quad.reverse()));
      }
    }
  }
  // The edge, all the way round.
  const n = (rows + 1) * (cols + 1);
  for (let r = 1; r <= rows; r++) {
    for (const c of [0, cols]) {
      const a = (r - 1) * (cols + 1) + c;
      const b = r * (cols + 1) + c;
      const q = [a, b, a + n, a + n, b, b + n];
      indices.push(...(c === 0 ? q.reverse() : q));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export class Rider {
  readonly group = new THREE.Group();
  private gear: Gear = 'board';
  private readonly board = new THREE.Group();
  private readonly skis: THREE.Group[] = [];
  private readonly poles: THREE.Mesh[] = [];
  private readonly boots: THREE.Group[] = [];
  private readonly shins: THREE.Mesh[] = [];
  private readonly thighs: THREE.Mesh[] = [];
  private readonly upperArms: THREE.Mesh[] = [];
  private readonly forearms: THREE.Mesh[] = [];
  private readonly mittens: THREE.Group[] = [];
  private readonly hips = new THREE.Group();
  private readonly chest = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly wing = new THREE.Group();
  private readonly suit: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly tilt = new THREE.Quaternion();
  private readonly shadowTilt = new THREE.Quaternion();
  // Pose values, eased so that no change of state snaps.
  private readonly p = { crouch: 0.25, lean: 0, tuck: 0, air: 0, grab: 0, skid: 0, wing: 0, suit: 0, lie: 0, lift: 0, plough: 0, push: 0, fall: 0 };
  private time = 0;
  private tumble = 0;

  constructor() {
    const jacket = cloth('#1d6f78');
    const jacketLight = cloth('#e9dcc3');
    const trousers = cloth('#8d7a63', 0.88);
    const rubber = cloth('#191b20', 0.6);
    const glove = cloth('#c4562f');
    const skin = cloth('#c98f6c', 0.65);
    const wool = cloth('#d9662f', 0.95);
    const deck = cloth('#e2a33b', 0.42);
    const stripe = cloth('#1d4752', 0.42);

    const deckMesh = new THREE.Mesh(boardShape(0.79, 0.15, 0.16, 0.85), deck);
    const inlay = new THREE.Mesh(boardShape(0.6, 0.05, 0, 0.2), stripe);
    inlay.position.y = 0.004;
    this.board.add(deckMesh, inlay);
    for (const z of [-0.26, 0.26]) {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.11, 0.03, 20), rubber);
      plate.position.set(0, 0.03, z);
      this.board.add(plate);
    }
    for (let i = 0; i < 2; i++) {
      const ski = new THREE.Group();
      const blade = new THREE.Mesh(boardShape(0.88, 0.05, 0.22, 0.15), deck);
      const binding = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 0.36), rubber);
      binding.position.y = 0.035;
      ski.add(blade, binding);
      this.skis.push(ski);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.007, 1.1, 6).translate(0, -0.48, 0), rubber);
      this.poles.push(pole);

      const boot = new THREE.Group();
      const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.17, 5, 12).rotateX(Math.PI / 2), rubber);
      shoe.position.set(0, 0.065, 0.045);
      const shaft = limb(0.072, 0.078, 0.2, rubber);
      shaft.position.y = 0.06;
      boot.add(shoe, shaft);
      this.boots.push(boot);
      this.shins.push(limb(0.078, 0.092, SHIN, trousers));
      this.thighs.push(limb(0.094, 0.118, THIGH, trousers));
      this.upperArms.push(limb(0.088, 0.074, UPPER_ARM, jacket));
      this.forearms.push(limb(0.074, 0.062, FOREARM, jacket));
      const mitten = new THREE.Group();
      const palm = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 10).scale(0.8, 1.15, 1), glove);
      palm.position.y = 0.05;
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.076, 0.074, 0.05, 18), jacketLight);
      mitten.add(palm, cuff);
      this.mittens.push(mitten);
    }

    const seat = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14).scale(1.08, 0.88, 0.92), trousers);
    this.hips.add(seat);

    const profile = [
      [0.0, -0.1], [0.15, -0.1], [0.205, -0.07], [0.212, 0.0], [0.2, 0.08], [0.208, 0.2], [0.222, 0.32],
      [0.212, 0.42], [0.165, 0.5], [0.1, 0.54], [0.085, 0.57], [0.0, 0.575],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const torso = new THREE.Mesh(new THREE.LatheGeometry(new THREE.SplineCurve(profile).getPoints(40), 28).scale(1, 1, 0.78), jacket);
    const yoke = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.028, 8, 30).rotateX(Math.PI / 2).scale(1, 1.6, 0.79), jacketLight);
    yoke.position.y = 0.36;
    const hem = new THREE.Mesh(new THREE.TorusGeometry(0.198, 0.022, 8, 30).rotateX(Math.PI / 2).scale(1, 1, 0.79), jacketLight);
    hem.position.y = -0.06;
    const pack = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.16, 6, 14).scale(1.15, 1, 0.6), wool);
    pack.position.set(0, 0.24, -0.17);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.082, 0.034, 10, 22).rotateX(Math.PI / 2), jacketLight);
    collar.position.y = 0.55;
    this.chest.add(torso, yoke, hem, pack, collar);

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.112, 22, 16).scale(0.92, 1.12, 1), skin);
    const hat = new THREE.Mesh(new THREE.SphereGeometry(0.128, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.96, 1.14, 1.03), wool);
    hat.position.y = 0.025;
    const fold = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.024, 8, 26).rotateX(Math.PI / 2).scale(0.97, 1.5, 1.04), jacketLight);
    fold.position.y = 0.035;
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.113, 0.013, 6, 26).rotateX(Math.PI / 2).scale(0.96, 1.6, 1.02), rubber);
    strap.position.y = -0.005;
    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(0.118, 22, 10, Math.PI * 0.19, Math.PI * 0.62, Math.PI * 0.38, Math.PI * 0.2),
      new THREE.MeshStandardMaterial({ color: '#f08a3c', roughness: 0.08, metalness: 0.75 }),
    );
    lens.position.set(0, 0.004, 0.008);
    this.head.add(skull, hat, fold, strap, lens);

    this.buildWing();
    const suitGeometry = new THREE.BufferGeometry();
    suitGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.suit = new THREE.Mesh(
      suitGeometry,
      new THREE.MeshStandardMaterial({ color: '#d9662f', roughness: 0.7, side: THREE.DoubleSide }),
    );
    this.suit.frustumCulled = false;
    // Its cloth changes shape every frame: a host drawing the figure elsewhere leaves it out by this name.
    this.suit.name = 'wingsuit';

    this.group.add(
      this.board, ...this.skis, ...this.poles, ...this.boots, ...this.shins, ...this.thighs,
      ...this.upperArms, ...this.forearms, ...this.mittens, this.hips, this.chest, this.head, this.wing, this.suit,
    );
    this.group.traverse((part) => {
      if (part instanceof THREE.Mesh) part.castShadow = part.receiveShadow = true;
    });
    this.group.name = 'rider';
    this.setGear('board');
  }

  get currentGear(): Gear {
    return this.gear;
  }

  setGear(gear: Gear): void {
    this.gear = gear;
    this.board.visible = gear === 'board';
    for (const part of [...this.skis, ...this.poles]) part.visible = gear === 'skis';
  }

  /** A small ram-air wing overhead: arched, with a seam between cells. */
  private buildWing(): void {
    const cells = 14;
    const positions: number[] = [];
    const colors: number[] = [];
    const lines: number[] = [];
    const bands = ['#e8ddc6', '#d9662f', '#e2a33b', '#1d6f78'].map((c) => new THREE.Color(c));
    const at = (u: number, v: number, top: number) => {
      const a = (u - 0.5) * 2.1;
      const bulge = top * 0.2 * Math.sin(Math.PI * Math.min(1, v * 1.25 + 0.06)) * (0.55 + 0.45 * Math.cos(a));
      const r = 2.05 + bulge;
      const chord = 1.05 * (1 - 0.55 * (2 * u - 1) ** 4);
      return V(Math.sin(a) * r, Math.cos(a) * r, (0.5 - v) * chord);
    };
    for (let i = 0; i < cells; i++) {
      const color = bands[[1, 1, 2, 0, 3, 0, 0, 0, 0, 3, 0, 2, 1, 1][i]];
      for (const top of [0, 1]) {
        for (let j = 0; j < 8; j++) {
          for (const half of [0, 1]) {
            // Two halves per cell, pinched at the seams, so each reads as inflated.
            const u0 = (i + half * 0.5) / cells;
            const u1 = (i + half * 0.5 + 0.5) / cells;
            const puff = (u: number) => (Math.abs((u * cells) % 1 - 0.5) < 0.01 ? 1.08 : 0.9);
            const a = at(u0, j / 8, top * puff(u0));
            const b = at(u1, j / 8, top * puff(u1));
            const c = at(u1, (j + 1) / 8, top * puff(u1));
            const d = at(u0, (j + 1) / 8, top * puff(u0));
            for (const p of [a, b, c, a, c, d]) {
              positions.push(p.x, p.y, p.z);
              colors.push(color.r, color.g, color.b);
            }
          }
        }
      }
      if (i % 2 === 0) {
        const p = at((i + 0.5) / cells, 0.3, 0);
        lines.push(p.x, p.y, p.z, p.x < 0 ? -0.16 : 0.16, 0.5, 0.02);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    this.wing.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide })));
    const cords = new THREE.BufferGeometry();
    cords.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    this.wing.add(new THREE.LineSegments(cords, new THREE.LineBasicMaterial({ color: '#2a2c33' })));
  }

  private static stretch(mesh: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3): void {
    mesh.position.copy(from);
    mesh.quaternion.setFromUnitVectors(UP, to.clone().sub(from).normalize());
  }

  private static orient(target: THREE.Object3D, up: THREE.Vector3, forward: THREE.Vector3): void {
    const y = up.clone().normalize();
    const x = new THREE.Vector3().crossVectors(y, forward).normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    target.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  }

  /** `dt` of 0 jumps straight to the pose. */
  update(s: RiderState, dt: number): void {
    const { p } = this;
    const snap = dt <= 0;
    const go = (rate: number) => (snap ? 1 : 1 - Math.exp(-rate * dt));
    this.time += dt;
    const jolt = s.grounded ? Math.sin(this.time * 23) * 0.012 * Math.min(1, s.speed / 18) : 0;
    const crouch = s.lying ? 0.2 : s.onLift ? 0.12
      : !s.grounded ? (s.grabbing ? 0.95 : s.suit ? 0.15 : 0.5)
        : 0.3 + s.tuck * (s.push > 0 ? 0.1 : 0.5) + s.windup * 0.5 + Math.abs(s.lean) * 0.22 + Math.abs(s.slide) * 0.25 + s.plough * 0.12;
    p.crouch += (Math.min(1, crouch) + jolt - p.crouch) * go(13);
    p.lean += (s.lean - p.lean) * go(12);
    p.tuck += (s.tuck - p.tuck) * go(9);
    p.air += ((s.grounded ? 0 : 1) - p.air) * go(9);
    p.grab += ((s.grabbing ? 1 : 0) - p.grab) * go(11);
    p.skid = s.slide;
    p.plough = s.plough;
    p.push += ((s.push > 0 ? 1 : 0) - p.push) * go(9);
    p.fall += ((s.fallen ? 1 : 0) - p.fall) * go(s.fallen ? 11 : 5);
    this.tumble = s.fallen ? this.tumble + dt * s.speed * 0.55 : 0;
    p.wing += ((s.wing ? 1 : 0) - p.wing) * go(7);
    p.suit += ((s.suit ? 1 : 0) - p.suit) * go(7);
    p.lie += ((s.lying || s.fallen ? 1 : 0) - p.lie) * go(7);
    p.lift += ((s.onLift ? 1 : 0) - p.lift) * go(7);
    const onBoard = this.gear === 'board';

    // Stand square to the snow; in the air, nose follows the flight a little.
    const normal = s.grounded ? s.normal : V(0, 1, 0).lerp(s.normal, 0.35).normalize();
    this.shadowTilt.setFromUnitVectors(UP, normal);
    this.tilt.slerp(this.shadowTilt, go(s.grounded ? 14 : 5));
    const flight = p.air * (THREE.MathUtils.clamp(-s.climb * 0.035, -0.25, 0.3) + p.suit * 0.95);
    const back = s.backwards ? -1 : 1;
    const across = Math.abs(p.skid);
    const yaw = s.heading + (s.backwards ? Math.PI : 0) + s.spin + p.skid * SLIDE_ANGLE - p.lean * (onBoard ? 0.5 : 0.22) * (1 - across) + this.tumble;
    // Into the turn; in a stop, back against the way the rider is sliding.
    const roll = back * (p.lean * 0.62 * (1 - across) * (1 - p.air * 0.6) - p.skid * 0.36);
    this.group.position.set(s.x, s.y + p.suit * p.air * 0.5, s.z);
    this.group.quaternion
      .copy(this.tilt)
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(flight * back, yaw, roll * (1 - p.lie) - p.lie * 1.42, 'YXZ')));

    // Which way the body faces: sideways on a board, opened towards the nose.
    // In a stop the body stays turned towards the way down, against the gear.
    const lean = p.lean * back;
    const sideways = mix(1.12, 0.75, p.tuck) - lean * 0.25;
    const open = onBoard ? (s.backwards ? Math.PI - sideways : sideways) + p.skid * 0.3 : p.skid * 0.85 + lean * 0.12;
    const face = V(-Math.sin(open), 0, Math.cos(open));
    const right = V(-face.z, 0, face.x);
    const feet = onBoard
      ? [V(0, 0.045, 0.26), V(0, 0.045, -0.26)]
      : [1, -1].map((side) => V(side * (0.13 + Math.abs(lean) * 0.03 + p.plough * 0.2), 0.05, -side * lean * 0.09 - p.plough * 0.08));
    const toes = onBoard
      ? [V(-Math.sin(1.2), 0, Math.cos(1.2)), V(-Math.sin(1.75), 0, Math.cos(1.75))]
      : [1, -1].map((side) => V(-side * Math.sin(p.plough * 0.42), 0, Math.cos(p.plough * 0.42)));
    // One foot off the board to push along.
    const stride = Math.sin(s.push * Math.PI * 2);
    if (onBoard && p.push > 0.02) {
      feet[1].lerp(V(-0.34, 0.02 + Math.max(0, -stride) * 0.14, -0.05 - stride * -0.34), p.push);
      toes[1].lerp(V(-0.1, 0, 1), p.push).normalize();
    }
    // Pulling the knees up in the air lifts the board to the body.
    const raise = p.air * (p.crouch - 0.3) * 0.5;
    for (const foot of feet) foot.y += Math.max(0, raise);
    this.board.position.y = Math.max(0, raise);

    const depth = p.crouch;
    const hipY = mix(0.93, 0.5, depth) + Math.max(0, raise) * 0.75;
    const hip = V(0, hipY, onBoard ? -0.02 : -0.02).addScaledVector(face, -0.02 - depth * 0.17);
    hip.x += lean * 0.1;
    const bend = mix(0.16, 1.02, p.tuck * 0.75 + p.grab * 0.35 + depth * 0.25) * (1 - p.wing * 0.7) * (1 - p.suit * p.air * 0.8);
    const spine = V(0, Math.cos(bend), 0).addScaledVector(face, Math.sin(bend));
    spine.x += lean * 0.34;
    spine.normalize();
    const neck = hip.clone().addScaledVector(spine, SPINE + 0.1);
    this.hips.position.copy(hip);
    Rider.orient(this.hips, V(0, 1, 0).lerp(spine, 0.4), face);
    this.chest.position.copy(hip).addScaledVector(spine, 0.07);
    Rider.orient(this.chest, spine, face);

    // Eyes stay on where the run goes, whatever the body does.
    const look = (onBoard || !s.backwards ? V(lean * -0.5, -0.12 + p.lie * 0.3, back) : V(-0.75, -0.1, -0.5)).lerp(face, 0.16).normalize();
    this.head.position.copy(neck).addScaledVector(spine, 0.1).addScaledVector(UP, 0.02).addScaledVector(look, 0.015);
    Rider.orient(this.head, V(0, 1, 0).lerp(spine, 0.35), look);

    const shoulderY = neck.clone().addScaledVector(spine, -0.14);
    const sides = [-1, 1]; // the left hand leads
    const hands: THREE.Vector3[] = [];
    const shoulders: THREE.Vector3[] = [];
    sides.forEach((side, i) => {
      const shoulder = shoulderY.clone().addScaledVector(right, side * 0.2);
      shoulders.push(shoulder);
      const out = right.clone().multiplyScalar(side);
      const sway = Math.sin(this.time * 1.7 + i * 2) * 0.015;
      const hand = shoulder.clone();
      if (onBoard) hand.addScaledVector(out, 0.3).addScaledVector(face, 0.17).addScaledVector(UP, -0.3 + sway + lean * side * 0.16);
      else hand.addScaledVector(out, 0.13).addScaledVector(face, 0.33).addScaledVector(UP, -0.28 + sway + lean * side * 0.1);
      const tucked = onBoard
        ? (side < 0 ? hip.clone().add(V(-0.12, 0.14, 0.42)) : hip.clone().add(V(0.12, 0.2, -0.4)))
        : neck.clone().addScaledVector(face, 0.28).addScaledVector(out, 0.08).addScaledVector(UP, -0.18);
      hand.lerp(tucked, p.tuck * (1 - p.air));
      hand.lerp(shoulder.clone().addScaledVector(out, 0.42).addScaledVector(UP, 0.1 + sway * 3), p.air * (1 - p.grab) * 0.85);
      hand.lerp(shoulder.clone().addScaledVector(out, 0.5).addScaledVector(spine, -0.14), p.suit);
      hand.lerp(shoulder.clone().addScaledVector(out, 0.04).addScaledVector(UP, 0.5), p.wing);
      // Double pole push: reach, plant, drive past the hips.
      if (!onBoard) hand.lerp(hip.clone().addScaledVector(out, 0.3).add(V(0, 0.12 + stride * 0.26, 0.12 + Math.cos(s.push * Math.PI * 2) * 0.4)), p.push);
      // Grab: the trailing hand takes the toe edge, the leading one counterbalances.
      const edge = onBoard ? V(-0.15, feet[0].y, 0.02) : V(-0.13, feet[1].y + 0.1, 0.02);
      if (side > 0) hand.lerp(edge, p.grab);
      if (side > 0 && p.lift > 0) hand.lerp(shoulder.clone().addScaledVector(UP, 0.45).add(V(0, 0, 0.1)), p.lift);
      hands.push(hand);
    });

    for (let i = 0; i < 2; i++) {
      const ankle = feet[i].clone().addScaledVector(UP, 0.15);
      const socket = hip.clone().addScaledVector(right, (onBoard ? -1 : -1) * (i === 0 ? 1 : -1) * 0.09).addScaledVector(UP, -0.03);
      const pole = toes[i].clone().multiplyScalar(0.8).add(face).add(V(0, 0.1, onBoard ? (i === 0 ? 0.35 : -0.15) : 0));
      const knee = solveJoint(socket, ankle, THIGH, SHIN, pole);
      Rider.stretch(this.thighs[i], knee, socket);
      Rider.stretch(this.shins[i], ankle, knee);
      this.boots[i].position.copy(feet[i]);
      Rider.orient(this.boots[i], UP, toes[i]);
      this.skis[i].position.copy(feet[i]).add(V(0, -0.045, 0));
      this.skis[i].rotation.set(0, Math.atan2(toes[i].x, toes[i].z), p.plough * (i === 0 ? -0.22 : 0.22));

      const out = right.clone().multiplyScalar(sides[i]);
      const elbowPole = out.clone().addScaledVector(UP, -0.9).addScaledVector(face, -0.5);
      const elbow = solveJoint(shoulders[i], hands[i], UPPER_ARM, FOREARM, elbowPole);
      Rider.stretch(this.upperArms[i], shoulders[i], elbow);
      Rider.stretch(this.forearms[i], elbow, hands[i]);
      this.mittens[i].position.copy(hands[i]);
      this.mittens[i].quaternion.copy(this.forearms[i].quaternion);
      this.poles[i].position.copy(hands[i]);
      this.poles[i].quaternion.setFromUnitVectors(UP, V(out.x * 0.12, 1, mix(0.25, 1.6, p.tuck)).normalize());
    }

    this.wing.visible = p.wing > 0.02;
    if (this.wing.visible) {
      this.wing.position.copy(neck).addScaledVector(UP, 0.1);
      this.wing.rotation.set(0.16 + Math.sin(this.time * 2.1) * 0.03, 0, p.lean * 0.5);
      this.wing.scale.set(mix(0.2, 1, p.wing), mix(0.5, 1, p.wing), mix(0.4, 1, p.wing));
    }
    this.suit.visible = p.suit > 0.05;
    if (this.suit.visible) {
      const flank = hip.clone().addScaledVector(spine, 0.02);
      const corners = [
        shoulders[0], hands[0], flank.clone().addScaledVector(right, -0.16),
        shoulders[1], hands[1], flank.clone().addScaledVector(right, 0.16),
        hip, feet[0].clone().addScaledVector(UP, 0.2), feet[1].clone().addScaledVector(UP, 0.2),
      ];
      const position = this.suit.geometry.getAttribute('position') as THREE.BufferAttribute;
      corners.forEach((c, i) => position.setXYZ(i, c.x, c.y, c.z));
      position.needsUpdate = true;
      this.suit.geometry.computeVertexNormals();
    }
  }
}
