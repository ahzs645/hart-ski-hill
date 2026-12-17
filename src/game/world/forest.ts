/**
 * Every tree the LiDAR found. All are drawn coarsely; those around the rider are
 * swapped for detailed ones, which also cast shadows. The trees are kept in cells of
 * `CELL_M`, and only the cells in reach are looked at, nearest first. Where more than
 * `FAR_MOST` could stand in reach at once (a large hill), those past `THIN_PAST_M` are
 * drawn thinned, evenly, by one share worked out for the whole hill, and the kinds of
 * tree are brought up to date one a frame.
 */

import * as THREE from 'three';
import type { Hill } from '../../hill/loadHill';
import type { LiftInfo, Vec2 } from '../../hill/types';
import type { HillTree, Land } from '../../terrain/surroundings';
import { ownTrees, type TreeModel } from './ownTrees';
import { distanceToPath } from './village';

const SNOW = 'vec3(0.9, 0.93, 1.0)';
const REFRESH_M = 18;
export const CELL_M = 128;
/** Most trees drawn far, of all kinds together. */
export const FAR_MOST = 80_000;
/** Within this, every tree in reach is drawn. */
export const THIN_PAST_M = 500;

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

/** The throw of the dice for the `i`th tree of a hill: the same every time, so everything agrees on which are bare. */
export const treeRoll = (tree: HillTree, i: number) => Math.abs(Math.sin(i * 91.7 + tree.x * 0.37) * 43758.5453) % 1;

interface Stand {
  near: THREE.InstancedMesh;
  far: THREE.InstancedMesh;
  x: Float32Array;
  z: Float32Array;
  rolls: Float32Array;
  matrices: Float32Array;
  tints: Float32Array;
  /** The trees of each cell, by `cellKey`, and those of them drawn when thinned. */
  cells: Map<number, number[]>;
  thinned: Map<number, number[]>;
}

const cellKey = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);

export class Forest {
  readonly group = new THREE.Group();
  private readonly stands: Stand[] = [];
  private readonly nearM: number;
  private readonly farM: number;
  /** The rider as the camera sees them; zero when nothing should dissolve. */
  private readonly rider = { value: new THREE.Vector3() };
  private lastX = Infinity;
  private lastZ = Infinity;
  /** The share of trees past `THIN_PAST_M` drawn: 1 unless the hill has more in reach than `FAR_MOST`. */
  readonly share: number;
  /** Kinds still to bring up to date since the rider last moved far enough, one a frame. */
  private pending: Stand[] = [];

  constructor(trees: HillTree[], land: Land, reach: { nearM: number; farM: number }) {
    this.group.name = 'forest';
    this.nearM = reach.nearM;
    this.farM = reach.farM;
    const byKind = new Map<TreeModel['id'], { tree: HillTree; roll: number }[]>();
    trees.forEach((tree, i) => {
      const roll = treeRoll(tree, i);
      const kind = treeKind(tree.heightM, roll);
      const list = byKind.get(kind) ?? [];
      list.push({ tree, roll });
      byKind.set(kind, list);
    });
    // The most trees that can be in reach at once, from a count of each cell: thinning follows from it.
    const counts = new Map<number, number>();
    for (const tree of trees) {
      const key = cellKey(Math.floor(tree.x / CELL_M), Math.floor(tree.z / CELL_M));
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let densest = 0;
    if (trees.length > FAR_MOST) {
      const cells = Math.ceil(this.farM / CELL_M);
      for (const key of counts.keys()) {
        const cx = Math.floor(key / 65536) - 32768;
        const cz = (key % 65536) - 32768;
        let sum = 0;
        for (let i = -cells; i <= cells; i++) {
          for (let j = -cells; j <= cells; j++) if ((i * i + j * j) * CELL_M * CELL_M <= this.farM * this.farM) sum += counts.get(cellKey(cx + i, cz + j)) ?? 0;
        }
        densest = Math.max(densest, sum);
      }
    }
    this.share = densest > FAR_MOST ? FAR_MOST / densest : 1;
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
      // Room for every tree of the kind, or, thinned, for its part of the far budget and its nearest.
      const far = this.share < 1 ? Math.min(n, Math.ceil((FAR_MOST * 1.25 * n) / trees.length)) : n;
      const stand: Stand = {
        near: new THREE.InstancedMesh(model.geometry, material, this.share < 1 ? Math.min(n, 12_000) : n),
        far: new THREE.InstancedMesh(model.farGeometry, material, far),
        x: new Float32Array(n),
        z: new Float32Array(n),
        rolls: new Float32Array(n),
        matrices: new Float32Array(n * 16),
        tints: new Float32Array(n * 3),
        cells: new Map(),
        thinned: new Map(),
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
        stand.rolls[i] = (roll * 7919) % 1;
        const key = cellKey(Math.floor(tree.x / CELL_M), Math.floor(tree.z / CELL_M));
        const cell = stand.cells.get(key);
        if (cell) cell.push(i);
        else stand.cells.set(key, [i]);
        if (stand.rolls[i] < this.share) {
          const kept = stand.thinned.get(key);
          if (kept) kept.push(i);
          else stand.thinned.set(key, [i]);
        }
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

  /** The cells in reach of (x, z), nearest first, with their distance: past `THIN_PAST_M`, their thinned trees. */
  private cellsInReach(s: Stand, x: number, z: number): { trees: number[]; distance: number }[] {
    const reach = Math.ceil(this.farM / CELL_M);
    const cx = Math.floor(x / CELL_M);
    const cz = Math.floor(z / CELL_M);
    const found: { trees: number[]; distance: number }[] = [];
    for (let i = cx - reach; i <= cx + reach; i++) {
      for (let j = cz - reach; j <= cz + reach; j++) {
        const distance = Math.hypot(Math.max(i * CELL_M - x, 0, x - (i + 1) * CELL_M), Math.max(j * CELL_M - z, 0, z - (j + 1) * CELL_M));
        if (distance > this.farM) continue;
        const trees = (distance < THIN_PAST_M ? s.cells : s.thinned).get(cellKey(i, j));
        if (trees) found.push({ trees, distance });
      }
    }
    return found.sort((a, b) => a.distance - b.distance);
  }

  /** Sorts trees into near and far again once the rider has moved far enough to matter. */
  update(x: number, z: number): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) >= REFRESH_M) {
      this.lastX = x;
      this.lastZ = z;
      this.pending = [...this.stands];
    }
    // A thinned (large) hill does one kind a frame; a small one all of them at once, as it always has.
    const now = this.share < 1 ? this.pending.splice(0, 1) : this.pending.splice(0);
    for (const s of now) {
      let near = 0;
      let far = 0;
      for (const { trees } of this.cellsInReach(s, this.lastX, this.lastZ)) {
        for (const i of trees) {
          const d = Math.hypot(s.x[i] - this.lastX, s.z[i] - this.lastZ);
          if (d > this.farM) continue;
          const isNear = d < this.nearM;
          if (!isNear && d >= THIN_PAST_M && s.rolls[i] >= this.share) continue;
          const mesh = isNear ? s.near : s.far;
          if ((isNear ? near : far) >= mesh.instanceMatrix.count) continue;
          const slot = isNear ? near++ : far++;
          (mesh.instanceMatrix.array as Float32Array).set(s.matrices.subarray(i * 16, i * 16 + 16), slot * 16);
          (mesh.instanceColor!.array as Float32Array).set(s.tints.subarray(i * 3, i * 3 + 3), slot * 3);
        }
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
 * Whether a point lies within `reachM` of any of some lines, asking only the stretches near it: the
 * same answer as measuring to every line (`distanceToPath`), in time that does not grow with the hill.
 */
export class LineReach {
  private readonly cellM: number;
  private readonly cells = new Map<number, [Vec2, Vec2][]>();

  constructor(lines: readonly Vec2[][], private readonly reachM: number) {
    this.cellM = Math.max(16, reachM * 2);
    for (const line of lines) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        const c0 = Math.floor((Math.min(a.x, b.x) - reachM) / this.cellM);
        const c1 = Math.floor((Math.max(a.x, b.x) + reachM) / this.cellM);
        const r0 = Math.floor((Math.min(a.z, b.z) - reachM) / this.cellM);
        const r1 = Math.floor((Math.max(a.z, b.z) + reachM) / this.cellM);
        for (let c = c0; c <= c1; c++) {
          for (let r = r0; r <= r1; r++) {
            const key = cellKey(c, r);
            const list = this.cells.get(key);
            if (list) list.push([a, b]);
            else this.cells.set(key, [[a, b]]);
          }
        }
      }
    }
  }

  /** True when (x, z) is no further than the reach from a line. */
  near(x: number, z: number): boolean {
    for (const [a, b] of this.cells.get(cellKey(Math.floor(x / this.cellM), Math.floor(z / this.cellM))) ?? []) {
      if (distanceToPath(x, z, [a, b]) <= this.reachM) return true;
    }
    return false;
  }
}

/** Trees are kept this far from a lift's line and its stations: a cabin hangs 3 m to the side of the line and is 2 m wide. */
const LIFT_CLEAR_M = 5;
/** Past each end of the line stand the wheel and the hut. */
const LIFT_END_M = 8;

/** A lift's line, carried on past its ends, and round its stations where the map has their outlines. */
function liftGround({ local, stations }: LiftInfo): Vec2[][] {
  const past = (end: Vec2, next: Vec2): Vec2 => {
    const long = Math.hypot(end.x - next.x, end.z - next.z) || 1;
    return { x: end.x + ((end.x - next.x) / long) * LIFT_END_M, z: end.z + ((end.z - next.z) / long) * LIFT_END_M };
  };
  if (local.length < 2) return [];
  const last = local.length - 1;
  return [[past(local[0], local[1]), ...local, past(local[last], local[last - 1])], ...[stations?.bottom, stations?.top].flatMap((ring) => (ring ? [[...ring, ring[0]]] : []))];
}

/**
 * Trees that stand clear of the runs and lifts, at the height the LiDAR found. Only those near the
 * hill need checking. A glade keeps its trees: it is skied among them.
 */
export function clearTrees(hill: Hill): HillTree[] {
  const { terrain } = hill;
  const runs = new LineReach(hill.runs.filter((run) => !run.gladed).map((run) => run.local), 5.5);
  const lifts = new LineReach(hill.lifts.flatMap(liftGround), LIFT_CLEAR_M);
  return hill.trees.filter((tree) => {
    if (!terrain.contains(tree.x, tree.z, 10)) return true;
    return !runs.near(tree.x, tree.z) && !lifts.near(tree.x, tree.z);
  });
}

/** The trees clear of the runs and lifts, at the height they are drawn (and hit) on the ride. */
export function standingTrees(hill: Hill): HillTree[] {
  return clearTrees(hill).map((tree) => {
    const heightM = drawnHeight(tree.heightM);
    return { ...tree, heightM, crownM: tree.crownM * Math.sqrt(heightM / tree.heightM) };
  });
}
