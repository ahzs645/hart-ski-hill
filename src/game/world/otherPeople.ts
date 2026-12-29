/** The other people on the hill in the ride's own picture (`others.ts` says who is where, `otherFigures.ts` what they look like). */

import * as THREE from 'three';
import { LOOKS, Wardrobe } from '../figure/otherFigures';
import { painted } from './lifts/shapes';
import { personFrame, STANCES, type OthersShown } from './others';

/** Corners gathered this finely for those near the eye, and for the rest. */
const NEAR_CELL_M = 0.035;
const FAR_CELL_M = 0.11;

export class OtherPeople {
  readonly group = new THREE.Group();
  private readonly fine = new Wardrobe(NEAR_CELL_M);
  private readonly plain = new Wardrobe(FAR_CELL_M);
  private readonly meshes = new Map<string, THREE.InstancedMesh>();
  private readonly material = painted(0.8);

  /** `most`: how many are drawn at once. `nearM`: those nearer are drawn in full and throw shadows. */
  constructor(readonly most: number, private readonly nearM: number) {
    this.group.name = 'other-people';
  }

  update({ people }: OthersShown): void {
    for (const mesh of this.meshes.values()) mesh.count = 0;
    // One new figure a frame at the most: each takes a few milliseconds to make, once.
    let made = false;
    for (const person of people) {
      const look = person.look % LOOKS.length;
      const near = person.away < this.nearM;
      const wardrobe = near ? this.fine : this.plain;
      if (!wardrobe.has(look, person.stance)) {
        if (made) continue;
        made = true;
      }
      const mesh = this.meshOf(near, look, person.stance);
      if (mesh.count < this.most) personFrame(person, mesh.instanceMatrix.array as Float32Array, mesh.count++ * 16);
    }
    for (const mesh of this.meshes.values()) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private meshOf(near: boolean, look: number, stance: number): THREE.InstancedMesh {
    const key = `${near}-${look * STANCES + stance}`;
    let mesh = this.meshes.get(key);
    if (mesh) return mesh;
    const { positions, normals, colors, indices } = (near ? this.fine : this.plain).figure(look, stance);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    mesh = new THREE.InstancedMesh(geometry, this.material, this.most);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    // Which are in sight is worked out in `others.ts`; the mesh's own sphere is of where they were.
    mesh.frustumCulled = false;
    mesh.castShadow = near;
    mesh.receiveShadow = true;
    this.meshes.set(key, mesh);
    this.group.add(mesh);
    return mesh;
  }
}
