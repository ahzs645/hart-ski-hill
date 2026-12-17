/**
 * Every tree the LiDAR found. All are drawn coarsely; those around the rider are
 * swapped for detailed ones, which also cast shadows.
 */

import * as THREE from 'three';
import type { Hill } from '../../hill/loadHill';
import type { HillTree, Land } from '../../terrain/surroundings';
import { ownTrees, type TreeModel } from './ownTrees';
import { distanceToPath } from './village';

const SNOW = 'vec3(0.9, 0.93, 1.0)';
const REFRESH_M = 18;

function createTreeMaterial(rider: { value: THREE.Vector3 }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRider = rider;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSnow;\nvarying vec2 vTreeSnow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTreeSnow = aSnow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTreeSnow;\nuniform vec3 uRider;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // A tree between the camera and the rider dissolves around the line of sight.
        float reach2 = dot(uRider, uRider);
        if (reach2 > 1.0) {
          float along = dot(-vViewPosition, uRider) / reach2;
          float aside = length(-vViewPosition - uRider * along);
          float grain = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (along < 0.93 && grain > smoothstep(0.8, 1.7, aside)) discard;
        }
        // The snow line falls part-way across a face, so the branch tips stay green.
        float treeSnow = smoothstep(0.22, 0.3, vTreeSnow.x) * step(0.5, vTreeSnow.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW}, treeSnow * 0.92);`,
      );
  };
  return material;
}

/** Which tree stands where: mostly spruce and fir, young spires when short, some bare birch. */
export function treeKind(heightM: number, roll: number): TreeModel['id'] {
  if (roll < 0.085) return 'birch';
  if (heightM < 7 && roll < 0.8) return 'spire';
  if (roll < 0.5) return 'spruce';
  return roll < 0.85 ? 'fir' : 'spire';
}

interface Stand {
  near: THREE.InstancedMesh;
  far: THREE.InstancedMesh;
  x: Float32Array;
  z: Float32Array;
  matrices: Float32Array;
  tints: Float32Array;
}

export class Forest {
  readonly group = new THREE.Group();
  private readonly stands: Stand[] = [];
  private readonly nearM: number;
  private readonly farM: number;
  /** The rider as the camera sees them; zero when nothing should dissolve. */
  private readonly rider = { value: new THREE.Vector3() };
  private lastX = Infinity;
  private lastZ = Infinity;

  constructor(trees: HillTree[], land: Land, reach: { nearM: number; farM: number }) {
    this.group.name = 'forest';
    this.nearM = reach.nearM;
    this.farM = reach.farM;
    const byKind = new Map<TreeModel['id'], { tree: HillTree; roll: number }[]>();
    trees.forEach((tree, i) => {
      const roll = Math.abs(Math.sin(i * 91.7 + tree.x * 0.37) * 43758.5453) % 1;
      const kind = treeKind(tree.heightM, roll);
      const list = byKind.get(kind) ?? [];
      list.push({ tree, roll });
      byKind.set(kind, list);
    });
    const material = createTreeMaterial(this.rider);
    const at = new THREE.Object3D();
    const tint = new THREE.Color();
    for (const model of ownTrees()) {
      const list = byKind.get(model.id) ?? [];
      const n = list.length;
      if (n === 0) continue;
      const box = model.geometry.boundingBox ?? (model.geometry.computeBoundingBox(), model.geometry.boundingBox!);
      const modelHeight = box.max.y;
      const modelWidth = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
      const stand: Stand = {
        near: new THREE.InstancedMesh(model.geometry, material, n),
        far: new THREE.InstancedMesh(model.farGeometry, material, n),
        x: new Float32Array(n),
        z: new Float32Array(n),
        matrices: new Float32Array(n * 16),
        tints: new Float32Array(n * 3),
      };
      list.forEach(({ tree, roll }, i) => {
        const tall = tree.heightM / modelHeight;
        const wide = (tree.crownM * 2.5) / modelWidth;
        const spin = (roll * 977) % 1;
        at.position.set(tree.x, land.elevationAt(tree.x, tree.z) - 0.1, tree.z);
        at.rotation.set((spin - 0.5) * 0.05, spin * Math.PI * 2, (((roll * 313) % 1) - 0.5) * 0.05);
        at.scale.set(wide, tall, wide);
        at.updateMatrix();
        at.matrix.toArray(stand.matrices, i * 16);
        const shade = 0.8 + 0.45 * ((roll * 571) % 1);
        tint.setRGB(shade * (1 + 0.12 * (spin - 0.5)), shade, shade * (1 - 0.15 * (spin - 0.5)));
        tint.toArray(stand.tints, i * 3);
        stand.x[i] = tree.x;
        stand.z[i] = tree.z;
      });
      for (const mesh of [stand.near, stand.far]) {
        mesh.setColorAt(0, tint);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor?.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.name = `tree-${model.id}`;
        this.group.add(mesh);
      }
      stand.near.castShadow = true;
      this.stands.push(stand);
    }
  }

  /** Keeps the rider at `target` in sight of the camera. */
  keepInSight(camera: THREE.Camera, target: THREE.Vector3 | null): void {
    camera.updateMatrixWorld();
    if (target) this.rider.value.copy(target).applyMatrix4(camera.matrixWorldInverse);
    else this.rider.value.set(0, 0, 0);
  }

  /** Sorts trees into near and far again once the rider has moved far enough to matter. */
  update(x: number, z: number): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) < REFRESH_M) return;
    this.lastX = x;
    this.lastZ = z;
    for (const s of this.stands) {
      let near = 0;
      let far = 0;
      for (let i = 0; i < s.x.length; i++) {
        const d = Math.hypot(s.x[i] - x, s.z[i] - z);
        if (d > this.farM) continue;
        const close = d < this.nearM;
        const mesh = close ? s.near : s.far;
        const slot = close ? near++ : far++;
        (mesh.instanceMatrix.array as Float32Array).set(s.matrices.subarray(i * 16, i * 16 + 16), slot * 16);
        (mesh.instanceColor!.array as Float32Array).set(s.tints.subarray(i * 3, i * 3 + 3), slot * 3);
      }
      for (const [mesh, count] of [[s.near, near], [s.far, far]] as const) {
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor!.needsUpdate = true;
      }
    }
  }
}

/** The models are of 9 m trees and look coarse at 25 m, so height above 8 m is drawn at half. */
const drawnHeight = (heightM: number) => Math.min(heightM, 8 + (heightM - 8) * 0.5);

/**
 * Trees that stand clear of the runs and lifts, at the height the LiDAR found. Only those near the
 * hill need checking.
 */
export function clearTrees(hill: Hill): HillTree[] {
  const { terrain } = hill;
  return hill.trees.filter((tree) => {
    if (!terrain.contains(tree.x, tree.z, 10)) return true;
    return (
      hill.runs.every((run) => distanceToPath(tree.x, tree.z, run.local) > 5.5) &&
      hill.lifts.every((lift) => distanceToPath(tree.x, tree.z, lift.local) > 3.5)
    );
  });
}

/** The trees clear of the runs and lifts, at the height they are drawn (and hit) on the ride. */
export function standingTrees(hill: Hill): HillTree[] {
  return clearTrees(hill).map((tree) => {
    const heightM = drawnHeight(tree.heightM);
    return { ...tree, heightM, crownM: tree.crownM * Math.sqrt(heightM / tree.heightM) };
  });
}
