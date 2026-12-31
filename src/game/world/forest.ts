/**
 * Every tree the LiDAR found. All are drawn coarsely; those around the rider are
 * swapped for detailed ones, which also cast shadows. The trees are kept in cells of
 * `CELL_M`, and only the cells in reach are looked at, nearest first. Where more than
 * `FAR_MOST` could stand in reach at once (a large hill), those past `THIN_PAST_M` are
 * drawn thinned, evenly, by one share worked out for the whole hill, and the kinds of
 * tree are brought up to date one a frame.
 *
 * The coarse trees of each kind lie in one buffer in order of where they stand round the rider: those within
 * `RING_M`, then `WEDGES` slices of the rest. Each slice is a mesh of its own, and `cull` hides those the camera does
 * not see, which on a phone held upright is most of them.
 */

import * as THREE from 'three';
import type { Hill } from '../../hill/loadHill';
import type { BareCrown } from '../rideRenderer';
import type { TreeSpecies } from '../../hill/forestZones';
import type { LiftInfo, Vec2 } from '../../hill/types';
import type { HillTree, Land } from '../../terrain/surroundings';
import { ownTrees, type TreeModel } from './ownTrees';
import { cellKey, LineReach } from './lineReach';
export { LineReach } from './lineReach';

const SNOW = 'vec3(0.9, 0.93, 1.0)';
const REFRESH_M = 18;
export const CELL_M = 128;
/** Most trees drawn far, of all kinds together. */
export const FAR_MOST = 80_000;
/** Within this, every tree in reach is drawn. */
export const THIN_PAST_M = 500;
/** The coarse trees nearer than this are always drawn; those past it by the slice they stand in. */
const RING_M = 160;
const WEDGES = 12;
/** Room for a crown past the slice its trunk stands in. */
const CROWN_M = 8;

function createTreeMaterial(rider: { value: THREE.Vector3 }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRider = rider;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSnow;\nattribute vec2 aBare;\nvarying vec2 vTreeSnow;\nvarying vec3 vTreeBare;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vTreeSnow = aSnow;
        // How far below the top of what is bare, metres, how much of it is, and which way round the trunk.
        vTreeBare = vec3(0.0);
        #ifdef USE_INSTANCING
          vTreeBare = vec3(aBare.x - (instanceMatrix * vec4(position, 1.0)).y, aBare.y, atan(position.z, position.x));
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTreeSnow;\nvarying vec3 vTreeBare;\nuniform vec3 uRider;')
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
        // Where the snow has been knocked off, clumps of it are left here and there.
        float clump = 0.5 + 0.25 * (sin(vTreeBare.z * 5.0 + vTreeBare.x * 3.1) + sin(vTreeBare.z * 11.0 - vTreeBare.x * 7.3));
        treeSnow *= 1.0 - smoothstep(-0.25, 0.25, vTreeBare.x) * smoothstep(clump - 0.12, clump + 0.12, vTreeBare.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW}, treeSnow * 0.92);`,
      );
  };
  return material;
}

/**
 * The model each species is drawn with. Two have none of their own: Douglas-fir is drawn as the fir, and western larch
 * as the pine, the nearest to its clear stem and high thin crown. Larch is bare in winter; it is drawn in needle, as
 * the engines that also draw the ride show it.
 */
const MODEL_OF: Record<TreeSpecies, TreeModel['id']> = {
  spruce: 'spruce',
  fir: 'fir',
  douglasFir: 'fir',
  pine: 'pine',
  westernLarch: 'pine',
  westernRedcedar: 'cedar',
  hemlock: 'hemlock',
  birch: 'birch',
};

/** Which model a tree is drawn with: its species', or the young spire for any young conifer. */
export function treeModel({ species, young }: Pick<HillTree, 'species' | 'young'>): TreeModel['id'] {
  return young && species !== 'birch' ? 'spire' : MODEL_OF[species];
}

/** A throw of the dice for how the `i`th tree of a hill stands (its turn, lean and shade): the same every time. */
const treeRoll = (tree: HillTree, i: number) => Math.abs(Math.sin(i * 91.7 + tree.x * 0.37) * 43758.5453) % 1;

interface Stand {
  near: THREE.InstancedMesh;
  /** For each tree drawn near: how high it is bare to, and how much of its snow is gone. */
  bare: THREE.InstancedBufferAttribute;
  /** Which tree of the stand each of those is. */
  drawn: number[];
  /** The ring round the rider, then the slices past it. */
  far: Slice[];
  farMatrices: THREE.InstancedInterleavedBuffer;
  farTints: THREE.InstancedInterleavedBuffer;
  /** The model's height, metres. */
  tallM: number;
  x: Float32Array;
  z: Float32Array;
  rolls: Float32Array;
  matrices: Float32Array;
  tints: Float32Array;
  /** The trees of each cell, by `cellKey`, and those of them drawn when thinned. */
  cells: Map<number, number[]>;
  thinned: Map<number, number[]>;
}

interface Slice {
  mesh: THREE.InstancedMesh;
  /** The corners of the ground it covers, at the lowest and highest its trees reach. None: always drawn. */
  corners: THREE.Vector3[];
}

/** Which slice of the coarse trees one stands in, `dx`, `dz` from the rider: 0 for the ring round them. */
export function sliceOf(dx: number, dz: number): number {
  if (dx * dx + dz * dz < RING_M * RING_M) return 0;
  return 1 + (Math.floor(((Math.atan2(dz, dx) + Math.PI) / (Math.PI * 2)) * WEDGES) % WEDGES);
}

/** The ground of a slice about (x, z), out to `farM`: four corners round everything in it. */
export function sliceCorners(slice: number, x: number, z: number, farM: number): [number, number][] {
  const from = ((slice - 1) / WEDGES) * Math.PI * 2 - Math.PI;
  const step = (Math.PI * 2) / WEDGES;
  // Past the arc, so the straight line between the outer corners is clear of it.
  const out = farM / Math.cos(step / 2);
  const inside = RING_M;
  return [from, from + step].flatMap((a): [number, number][] => [inside * Math.cos(step / 2), out].map((reach) => [x + Math.cos(a) * reach, z + Math.sin(a) * reach]));
}

export class Forest {
  readonly group = new THREE.Group();
  private readonly stands: Stand[] = [];
  private nearM: number;
  private farM: number;
  /** The rider as the camera sees them; zero when nothing should dissolve. */
  private readonly rider = { value: new THREE.Vector3() };
  private lastX = Infinity;
  private lastZ = Infinity;
  /** The share of trees past `THIN_PAST_M` drawn: 1 unless the hill has more in reach than `FAR_MOST`. */
  readonly share: number;
  private readonly frustum = new THREE.Frustum();
  private readonly toView = new THREE.Matrix4();
  /** Kinds still to bring up to date since the rider last moved far enough, one a frame. */
  private pending: Stand[] = [];
  /** The trees whose snow has come off, by where they stand. */
  private crowns = new Map<string, BareCrown>();

  constructor(trees: HillTree[], land: Land, reach: { nearM: number; farM: number }, maxFarM = reach.farM) {
    this.group.name = 'forest';
    this.nearM = reach.nearM;
    this.farM = reach.farM;
    const byKind = new Map<TreeModel['id'], { tree: HillTree; roll: number }[]>();
    trees.forEach((tree, i) => {
      const roll = treeRoll(tree, i);
      const kind = treeModel(tree);
      const list = byKind.get(kind) ?? [];
      list.push({ tree, roll });
      byKind.set(kind, list);
    });
    // Plan thinning once for the widest view, so a quality change never rebuilds the tree index.
    const counts = new Map<number, number>();
    for (const tree of trees) {
      const key = cellKey(Math.floor(tree.x / CELL_M), Math.floor(tree.z / CELL_M));
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let densest = 0;
    if (trees.length > FAR_MOST) {
      const cells = Math.ceil(maxFarM / CELL_M);
      for (const key of counts.keys()) {
        const cx = Math.floor(key / 65536) - 32768;
        const cz = (key % 65536) - 32768;
        let sum = 0;
        for (let i = -cells; i <= cells; i++) {
          for (let j = -cells; j <= cells; j++) if ((i * i + j * j) * CELL_M * CELL_M <= maxFarM * maxFarM) sum += counts.get(cellKey(cx + i, cz + j)) ?? 0;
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
      const nearest = this.share < 1 ? Math.min(n, 12_000) : n;
      // The model's own numbers, with room beside them for what is bare of each tree.
      const nearGeometry = new THREE.BufferGeometry().copy(model.geometry);
      const bare = new THREE.InstancedBufferAttribute(new Float32Array(nearest * 2), 2).setUsage(THREE.DynamicDrawUsage);
      nearGeometry.setAttribute('aBare', bare);
      const stand: Stand = {
        near: new THREE.InstancedMesh(nearGeometry, material, nearest),
        bare,
        drawn: [],
        far: Array.from({ length: WEDGES + 1 }, () => ({ mesh: new THREE.InstancedMesh(model.farGeometry, material, 0), corners: [] })),
        farMatrices: new THREE.InstancedInterleavedBuffer(new Float32Array(far * 16), 16).setUsage(THREE.DynamicDrawUsage),
        farTints: new THREE.InstancedInterleavedBuffer(new Float32Array(far * 3), 3).setUsage(THREE.DynamicDrawUsage),
        tallM: modelHeight,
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
      stand.near.setColorAt(0, tint);
      stand.near.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      stand.near.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      stand.far.forEach(({ mesh }) => place(mesh, stand, 0, 0));
      for (const mesh of [stand.near, ...stand.far.map((slice) => slice.mesh)]) {
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.name = `tree-${model.id}`;
        this.group.add(mesh);
      }
      stand.near.castShadow = true;
      this.stands.push(stand);
    }
  }

  /** Reuse the meshes. Even a stationary rider needs a refresh after a change of reach. */
  setReach({ nearM, farM }: { nearM: number; farM: number }): void {
    if (nearM === this.nearM && farM === this.farM) return;
    this.nearM = nearM;
    this.farM = farM;
    this.lastX = Infinity;
  }

  /** The trees nearest the rider whose snow has come off, instead of those before. */
  setBare(crowns: readonly BareCrown[]): void {
    this.crowns = new Map(crowns.map((crown) => [placeKey(crown.x, crown.z), crown]));
    for (const stand of this.stands) this.bareIn(stand);
  }

  /** Writes down what is bare of each tree a stand draws near. */
  private bareIn({ x, z, bare, drawn }: Stand): void {
    const values = bare.array as Float32Array;
    drawn.forEach((tree, slot) => {
      const crown = this.crowns.size ? this.crowns.get(placeKey(x[tree], z[tree])) : undefined;
      values[slot * 2] = crown?.topY ?? 0;
      values[slot * 2 + 1] = crown?.share ?? 0;
    });
    send(bare, drawn.length * 2);
  }

  /** Keeps the rider at `target` in sight of the camera. */
  keepInSight(camera: THREE.Camera, target: THREE.Vector3 | null): void {
    camera.updateMatrixWorld();
    if (target) this.rider.value.copy(target).applyMatrix4(camera.matrixWorldInverse);
    else this.rider.value.set(0, 0, 0);
  }

  /** Hides the slices of coarse trees that `camera` does not see. For each picture, after `update`. */
  cull(camera: THREE.Camera): void {
    this.frustum.setFromProjectionMatrix(this.toView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const { far } of this.stands) {
      for (const { mesh, corners } of far) {
        // Out of sight when every corner is past one same side of the view.
        const hidden = corners.length > 0 && this.frustum.planes.some((plane) => corners.every((corner) => plane.distanceToPoint(corner) < -CROWN_M));
        mesh.visible = mesh.count > 0 && !hidden;
      }
    }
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
      const nearMatrices = s.near.instanceMatrix.array as Float32Array;
      const nearTints = s.near.instanceColor!.array as Float32Array;
      const slices: number[][] = s.far.map(() => []);
      const most = s.farMatrices.count;
      let near = 0;
      let far = 0;
      s.drawn.length = 0;
      for (const { trees } of this.cellsInReach(s, this.lastX, this.lastZ)) {
        for (const i of trees) {
          const dx = s.x[i] - this.lastX;
          const dz = s.z[i] - this.lastZ;
          const d = Math.hypot(dx, dz);
          if (d > this.farM) continue;
          if (d < this.nearM) {
            if (near >= s.near.instanceMatrix.count) continue;
            nearMatrices.set(s.matrices.subarray(i * 16, i * 16 + 16), near * 16);
            nearTints.set(s.tints.subarray(i * 3, i * 3 + 3), near * 3);
            s.drawn.push(i);
            near++;
          } else if (far < most && (d < THIN_PAST_M || s.rolls[i] < this.share)) {
            slices[sliceOf(dx, dz)].push(i);
            far++;
          }
        }
      }
      s.near.count = near;
      send(s.near.instanceMatrix, near * 16);
      send(s.near.instanceColor!, near * 3);
      this.bareIn(s);
      const matrices = s.farMatrices.array as Float32Array;
      const tints = s.farTints.array as Float32Array;
      let slot = 0;
      s.far.forEach((slice, k) => {
        const first = slot;
        let low = Infinity;
        let high = -Infinity;
        for (const i of slices[k]) {
          matrices.set(s.matrices.subarray(i * 16, i * 16 + 16), slot * 16);
          tints.set(s.tints.subarray(i * 3, i * 3 + 3), slot * 3);
          // The foot of the tree, and its top: the model's height by its upright scale.
          low = Math.min(low, s.matrices[i * 16 + 13]);
          high = Math.max(high, s.matrices[i * 16 + 13] + s.matrices[i * 16 + 5] * s.tallM);
          slot++;
        }
        place(slice.mesh, s, first, slot - first);
        slice.corners =
          k && slot > first
            ? sliceCorners(k, this.lastX, this.lastZ, this.farM).flatMap(([x, z]) => [new THREE.Vector3(x, low, z), new THREE.Vector3(x, high, z)])
            : [];
      });
      send(s.farMatrices, slot * 16);
      send(s.farTints, slot * 3);
    }
  }
}

/** A tree by where it stands, to the precision the stands keep it in. */
const placeKey = (x: number, z: number) => `${Math.fround(x)},${Math.fround(z)}`;

/** Points a slice's mesh at its trees in the stand's buffers. New attributes: three.js reads an old one's offset once. */
function place(mesh: THREE.InstancedMesh, { farMatrices, farTints }: Stand, first: number, count: number): void {
  mesh.instanceMatrix = new THREE.InterleavedBufferAttribute(farMatrices, 16, first * 16) as unknown as THREE.InstancedBufferAttribute;
  mesh.instanceColor = new THREE.InterleavedBufferAttribute(farTints, 3, first * 3) as unknown as THREE.InstancedBufferAttribute;
  mesh.count = count;
}

/** Sends the first `used` numbers of a buffer to the graphics card, not its empty room. */
function send(buffer: THREE.BufferAttribute | THREE.InterleavedBuffer, used: number): void {
  buffer.clearUpdateRanges();
  buffer.addUpdateRange(0, used);
  buffer.needsUpdate = true;
}

/**
 * The models are of 9 m trees and look coarse at 25 m, so height above 8 m is drawn at half. At the full height their
 * boughs are the size of the rider and the trees shade whole runs. A picture that draws trees at their surveyed height
 * says so (`RideRenderer.fullHeightTrees`), and the rider meets them at that height.
 */
const drawnHeight = (heightM: number) => Math.min(heightM, 8 + (heightM - 8) * 0.5);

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

/** The trees clear of the runs and lifts, at the height the ride's own picture draws them (and the rider hits them there). */
export function standingTrees(hill: Hill, surveyed = clearTrees(hill)): HillTree[] {
  return surveyed.map((tree) => {
    const heightM = drawnHeight(tree.heightM);
    return { ...tree, heightM, crownM: tree.crownM * Math.sqrt(heightM / tree.heightM) };
  });
}
