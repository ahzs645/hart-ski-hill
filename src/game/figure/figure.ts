/**
 * The figure put together: the clothes bent over the bones, and the hard things each on the bone or the
 * gear that carries it. One call to `wear` moves everything to a pose.
 */

import * as THREE from 'three';
import { bendClothes, clothes } from './clothes';
import { boardBootMesh, boardCuffMesh, boardMesh, goggleMeshes, gloveMesh, headMesh, packMesh, poleMesh, skiCuffMesh, skiMesh, skiShellMesh, type GearMesh } from './gear';
import { poseOf, STILL, type Gear, type Pose, type Posed } from './pose';
import { BONE, BONES, bonesOf, movesOf, settleHalves, type Frame } from './skeleton';

const SIDES = [1, -1] as const;
/** Draws nothing and hides nothing; what wears it still throws a shadow. */
const UNSEEN = new THREE.MeshStandardMaterial({ colorWrite: false, depthWrite: false });

export class Figure {
  readonly group = new THREE.Group();
  /** The jacket, trousers and gaiter: their vertices move with every pose. */
  readonly body: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  /** Where the bones are, for whatever else hangs on the figure. */
  posed: Posed;
  bones: Frame[] = [];
  private readonly moves = new Float64Array(BONES * 12);
  /** What is carried by a bone. */
  private readonly carried: { mesh: GearMesh; bone: number; gear?: Gear }[] = [];
  private readonly fists: GearMesh[] = [];
  private readonly hands: GearMesh[] = [];
  private readonly board = boardMesh();
  private readonly skis = SIDES.map(skiMesh);
  private readonly poles = SIDES.map(() => poleMesh());
  private gear: Gear = 'board';
  /** What is on or behind the head, and so round the eye of a rider seen from inside: hidden there, the shadow kept. */
  private readonly headgear: { mesh: GearMesh; material: GearMesh['material'] }[] = [];
  private headless = false;

  constructor() {
    const cut = clothes();
    const geometry = new THREE.BufferGeometry();
    const moving = (from: Float32Array) => new THREE.BufferAttribute(from.slice(), 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', moving(cut.positions));
    geometry.setAttribute('normal', moving(cut.normals));
    geometry.setAttribute('color', new THREE.BufferAttribute(cut.colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(cut.indices, 1));
    this.body = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 }));
    this.body.name = 'clothes';
    this.body.frustumCulled = false;

    const on = (bone: number, mesh: GearMesh, gear?: Gear) => this.carried.push({ mesh, bone, gear });
    on(BONE.head, headMesh());
    for (const mesh of goggleMeshes()) on(BONE.head, mesh);
    on(BONE.chest, packMesh());
    this.headgear.push(...this.carried.map(({ mesh }) => ({ mesh, material: mesh.material })));
    SIDES.forEach((side, i) => {
      this.fists.push(gloveMesh(side, true));
      this.hands.push(gloveMesh(side, false));
      on(BONE.hand + i, this.fists[i]);
      on(BONE.hand + i, this.hands[i]);
      on(BONE.foot + i, skiShellMesh(), 'skis');
      on(BONE.shin + i, skiCuffMesh(), 'skis');
      on(BONE.foot + i, boardBootMesh(), 'board');
      on(BONE.shin + i, boardCuffMesh(), 'board');
    });
    this.group.add(this.body, ...this.carried.map(({ mesh }) => mesh), this.board, ...this.skis, ...this.poles);
    for (const part of this.group.children) part.castShadow = part.receiveShadow = true;
    this.posed = poseOf(this.gear, STILL);
    this.setGear('board');
  }

  get currentGear(): Gear {
    return this.gear;
  }

  setGear(gear: Gear): void {
    this.gear = gear;
    for (const { mesh, gear: of } of this.carried) mesh.visible = !of || of === gear;
    if (this.headless) for (const { mesh } of this.headgear) mesh.visible = false;
    this.board.visible = gear === 'board';
    for (const part of [...this.skis, ...this.poles]) part.visible = gear === 'skis';
  }

  /**
   * Takes the head, goggles and pack out of the picture, or puts them back: the eye is where they are. `shadow`: they
   * are left there unseen, so the shadow on the snow keeps its head.
   */
  setHeadless(headless: boolean, shadow = false): void {
    this.headless = headless && !shadow;
    for (const { mesh, material } of this.headgear) {
      mesh.visible = !this.headless;
      mesh.material = headless && shadow ? UNSEEN : material;
    }
  }

  /** How bone `i` has moved what it carries from the stance the clothes are cut in. */
  moveOf(i: number, out: THREE.Matrix4): THREE.Matrix4 {
    const m = this.moves;
    const o = i * 12;
    return out.set(m[o], m[o + 1], m[o + 2], m[o + 3], m[o + 4], m[o + 5], m[o + 6], m[o + 7], m[o + 8], m[o + 9], m[o + 10], m[o + 11], 0, 0, 0, 1);
  }

  wear(pose: Pose): void {
    // Closed round a pole, or round the lines of the wing.
    const closed = this.gear === 'skis' || pose.wing > 0.5;
    for (const pole of this.poles) pole.visible = this.gear === 'skis' && pose.wing < 0.12 && pose.suit < 0.12;
    for (const mesh of this.fists) mesh.visible = closed;
    for (const mesh of this.hands) mesh.visible = !closed;
    const posed = (this.posed = poseOf(this.gear, pose));
    const bones = (this.bones = bonesOf(posed.joints));
    settleHalves(bones);
    movesOf(bones, this.moves);
    const { position, normal } = this.body.geometry.attributes as Record<string, THREE.BufferAttribute>;
    bendClothes(clothes(), this.moves, posed.bent, position.array as Float32Array, normal.array as Float32Array);
    position.needsUpdate = normal.needsUpdate = true;
    const put = (mesh: THREE.Object3D, { p, q }: Frame) => {
      mesh.position.copy(p);
      mesh.quaternion.copy(q);
    };
    for (const { mesh, bone } of this.carried) put(mesh, bones[bone]);
    put(this.board, posed.board);
    posed.skis.forEach((frame, i) => put(this.skis[i], frame));
    posed.poles.forEach((frame, i) => put(this.poles[i], frame));
  }
}
