/**
 * The ride's own things for a host that draws the ride with an engine of its own, without a WebGL
 * context: the scenery as plain meshes, the rider as a figure posed by the same code as the ride's
 * own, and the spray as numbers (`SprayPuffs`). Everything is made by the builders the three.js
 * picture uses (`world/village.ts`, `world/ground.ts`, `rider.ts`) and then read out as numbers, so
 * the two pictures hold the same houses, lifts, poles, rails, jumps and rider.
 *
 * Frame: the hill's own, metres, `x` east, `y` up, `z` south. A 4 × 4 matrix is 16 numbers,
 * column-major (three.js's order).
 */

import * as THREE from 'three';
import type { Hill } from '../hill/loadHill';
import { ROUTE_COLOR } from '../map/mapRenderer';
import { clothes, piecesOf, type Piece } from './figure/clothes';
import { LOOKS, Wardrobe } from './figure/otherFigures';
import { partsOf, readGeometry, shown, thinSolid, type Coloured, type Part, type PlainMesh } from './plainMesh';
import { Rider, type Gear } from './rider';
import type { Point3, RideDress, RiderPose, RideViewpoint, RideWorld } from './rideRenderer';
import { createFurniture } from './world/furniture';
import { shapedSnow, type Surface } from './world/ground';
import { heldFrames, hang, modelOf, riddenFrames, riddenModels } from './world/lifts/carriers';
import type { Carrier, LiftLine } from './world/lifts/liftLine';
import { createLifts } from './world/lifts/lifts';
import { riddenBar } from './world/lifts/models';
import { painted } from './world/lifts/shapes';
import { lampPosts, nightGlow } from './world/nightParts';
import { personFrame, STANCES, type OthersShown, type TowedPerson } from './world/others';
import { createHouses, createRunFurniture, houseFootprints } from './world/village';

export type { PlainMesh } from './plainMesh';
export { clearTrees } from './world/forest';
export { SprayPuffs, SPRAY_PUFFS, type SnowKind } from './world/sprayPuffs';

/** How thick a line is drawn as a solid, metres across. */
const CABLE_M = 0.05;
/** A lift's rope, thicker than it is: an engine does not widen it with distance, and at its true size it breaks up past one tower. */
const HAUL_ROPE_M = 0.11;
/** Keep the suspension lines visible from the wider chase camera with the canopy open. */
const CORD_M = 0.032;

function named(parts: Part[], prefix: string): PlainMesh[] {
  return parts.map(({ object, mesh }, i) => ({ id: `${prefix}/${object.name || object.type.toLowerCase()}-${i}`, ...mesh }));
}

function fromSurface(surface: Surface, id: string): PlainMesh {
  return {
    id,
    positions: Float32Array.from(surface.positions),
    normals: Float32Array.from(surface.normals),
    colors: Float32Array.from(surface.colors),
    indices: Uint32Array.from(surface.indices),
    roughness: 0.9,
  };
}

/**
 * What stands still on the ride, apart from the ground and the trees: the houses, the lifts (towers,
 * stations and ropes; what moves along them is `LiftCarriers`), the marker poles, bunting and park rails along the runs, the signs, racks and the like about the stations, and
 * the shaped snow of the jumps and moguls. In the hill's frame.
 */
export function rideScenery(hill: Hill, world: Pick<RideWorld, 'shapes' | 'lifts' | 'trees'>): PlainMesh[] {
  const meshes: PlainMesh[] = [
    ...named(partsOf(createHouses(houseFootprints(hill), hill.land), false, CABLE_M), 'houses'),
    ...named(partsOf(createLifts(hill, world.lifts, undefined, HAUL_ROPE_M), false, CABLE_M), 'lifts'),
    ...named(partsOf(createRunFurniture(hill), false, CABLE_M), 'runs'),
    ...named(partsOf(createFurniture(hill, world), false, CABLE_M), 'furniture'),
  ];
  shapedSnow(hill.terrain, world.shapes).forEach((surface, i) => {
    if (surface.indices.length) meshes.push(fromSurface(surface, `shaped-snow/${i}`));
  });
  return meshes.filter((mesh) => mesh.indices.length > 0 && (!mesh.instances || mesh.instances.length > 0));
}

/**
 * A line to follow (as `RideRenderer.setRoute` is given it, already lifted clear of the snow) as a
 * thin solid in the route's violet, drawn without light. Null for no line.
 */
export function routeMesh(line: readonly Point3[] | null, widthM = 0.22): PlainMesh | null {
  if (!line || line.length < 2) return null;
  const points = line.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  return { id: 'route', ...thinSolid(points, widthM, new THREE.Color(ROUTE_COLOR)), unlit: true };
}

type ClothMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

/**
 * The rider as numbers: the figure's parts once, as meshes in their own frames (`parts`), and for
 * each pose one matrix for each part (`transforms`) into the hill's frame. The figure is the ride's
 * own (`rider.ts`) and is posed by the same code. A part not shown (the board on skis, the wing on the
 * ground, the suit unworn, everything when the rider is hidden) has a matrix of zeros.
 *
 * The clothes and the wingsuit's cloth change shape each pose: they are the last two parts, declared
 * `reshaped`, and `shapes` gives their vertices for the pose. For an engine that cannot reshape a mesh
 * the clothes are there a second time, cut into stiff pieces that each go with a bone: with
 * `transforms(out, false)` the pieces are shown instead, and neither reshaped part.
 */
export class RiderFigure {
  readonly parts: readonly PlainMesh[];
  private readonly rider = new Rider();
  private readonly objects: THREE.Object3D[];
  private readonly pieces: Piece[];
  private readonly cloths: ClothMesh[];
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private visible = true;

  constructor() {
    const parts = partsOf(this.rider.group, true, CORD_M);
    this.objects = parts.map((part) => part.object);
    this.pieces = piecesOf(clothes());
    const { body } = this.rider.figure;
    this.cloths = [body, this.rider.group.getObjectByName('wingsuit') as ClothMesh];
    const { roughness } = body.material;
    this.parts = [
      ...parts.map(({ object, mesh }, i) => ({ id: `rider/${String(i).padStart(2, '0')}-${object.name || 'part'}`, ...mesh })),
      ...this.pieces.map(({ bone, ...mesh }) => ({ id: `rider/piece-${bone}`, ...mesh, roughness })),
      ...this.cloths.map((cloth) => ({
        id: `rider/${cloth.name}`,
        ...faced(readGeometry(cloth.geometry, cloth.material, null, null)),
        reshaped: true as const,
      })),
    ];
  }

  /** The new vertices of each reshaped part for the pose, in the part's own frame; none for one not shown. */
  shapes(): Array<{ id: string; positions: Float32Array; normals: Float32Array }> {
    if (!this.visible) return [];
    return this.cloths.filter((cloth) => shown(cloth, this.rider.group)).map((cloth) => {
      const positions = cloth.geometry.getAttribute('position').array as Float32Array;
      const normals = cloth.geometry.getAttribute('normal').array as Float32Array;
      const shape = cloth.material.side === THREE.DoubleSide
        ? { positions: twice(positions, 1), normals: twice(normals, -1) }
        : { positions: positions.slice(), normals: normals.slice() };
      return { id: `rider/${cloth.name}`, ...faced(shape) };
    });
  }

  get gear(): Gear {
    return this.rider.currentGear;
  }

  setGear(gear: Gear): void {
    this.rider.setGear(gear);
  }

  /** Hides the whole figure or shows it again; `headless`, without what is round the rider's own eyes (first person). */
  show(visible: boolean, headless = false): void {
    this.visible = visible;
    this.rider.figure.setHeadless(headless);
  }

  /** As `RideRenderer.poseRider`: at once when `dt` is 0, eased towards the pose otherwise. */
  pose(pose: RiderPose, dt: number): void {
    const { x, y, z } = pose.normal;
    this.rider.update({ ...pose, normal: this.normal.set(x, y, z) }, dt);
  }

  /**
   * Sixteen numbers for each part, in the order of `parts`, written into `out` when given. `reshapes`:
   * whether whoever draws them takes `shapes`; if not, the clothes come in stiff pieces.
   */
  transforms(out = new Float32Array(this.parts.length * 16), reshapes = true): Float32Array {
    const { group, figure } = this.rider;
    group.updateMatrixWorld(true);
    out.fill(0);
    if (!this.visible) return out;
    const put = (part: number, { elements }: THREE.Matrix4) => out.set(elements, part * 16);
    this.objects.forEach((object, i) => shown(object, group) && put(i, object.matrixWorld));
    const first = this.objects.length;
    if (reshapes) this.cloths.forEach((cloth, i) => shown(cloth, group) && put(first + this.pieces.length + i, cloth.matrixWorld));
    else {
      const move = new THREE.Matrix4();
      this.pieces.forEach(({ bone }, i) => put(first + i, figure.moveOf(bone, move).premultiply(figure.body.matrixWorld)));
    }
    return out;
  }
}

/** How many of the bars other people hold are drawn at once for an engine. */
const HELD_BARS = 12;
/** How many cabins of one model are lit at once for an engine: past the nearest few their windows are a pixel. */
const LIT_CABINS = 16;

/**
 * What moves along the lifts, as numbers for an engine: a few chairs, cabins and bars of each model (`parts`), put each
 * frame on those nearest the eye (`transforms`), and those the rider is on. One not in use has a matrix of zeros.
 */
export class LiftCarriers {
  readonly parts: PlainMesh[] = [];
  private readonly pools: { first: number; size: number; lines: { line: LiftLine; index: number }[] }[] = [];
  private readonly glows: { first: number; size: number; of: number }[] = [];
  /** The first part of what carries a rider on each lift. */
  private readonly ridden: (number | undefined)[] = [];
  /** The first of `HELD_BARS` drums, then as many cords and Ts, for the bars other people hold; -1 for none. */
  private held = -1;
  private readonly at = {} as Carrier;

  /** `most`: how many of one model are drawn at once; 48 cost SmartImposter nothing that could be measured (17 December 2026). */
  constructor(private readonly lifts: readonly LiftLine[], dress: Pick<RideDress, 'cabin' | 'cabinPaint'>, most = 40) {
    const material = painted(0.55);
    const add = (id: string, geometry: THREE.BufferGeometry, times = 1, unlit = false) => {
      const first = this.parts.length;
      const mesh = readGeometry(geometry, material, null, null);
      for (let i = 0; i < times; i++) this.parts.push({ id: `lift/${id}-${i}`, ...mesh, ...(unlit ? { unlit: true as const } : {}) });
      return first;
    };
    const pools = new Map<string, (typeof this.pools)[number] & { ridden?: number }>();
    lifts.forEach((line, index) => {
      if (line.carriers === 0) return;
      const { key, near, glow } = modelOf(line, index, dress);
      let pool = pools.get(key);
      if (!pool) {
        const total = lifts.reduce((sum, other, i) => sum + (other.carriers && modelOf(other, i, dress).key === key ? other.carriers : 0), 0);
        const size = Math.min(most, total);
        pool = { first: add(key, near(), size), size, lines: [] };
        if (line.kind !== 'gondola') pool.ridden = riddenModels(line).map((geometry, i) => add(`${key}-ridden-${i}`, geometry))[0];
        pools.set(key, pool);
        this.pools.push(pool);
        // What is lit of the nearest by night: the pool hands its cabins out nearest first.
        const lit = Math.min(size, LIT_CABINS);
        if (glow) this.glows.push({ first: add(`${key}-lit`, glow.near(), lit, true), size: lit, of: pool.first });
      }
      pool.lines.push({ line, index });
      this.ridden[index] = pool.ridden;
    });
    if (lifts.some((line) => line.kind === 'drag'))
      this.held = Object.entries(riddenBar()).map(([part, geometry]) => add(`held-${part}`, geometry, HELD_BARS))[0];
  }

  /** Sixteen numbers for each part, in the order of `parts`, into the hill's frame. `lit`: whether the cabins' lamps are on. `towed`: the other people on tow bars. */
  transforms(view: RideViewpoint, out = new Float32Array(this.parts.length * 16), lit = false, towed: readonly TowedPerson[] = []): Float32Array {
    out.fill(0);
    const { eye, target, seat, clock = 0 } = view;
    const [ax, ay, az] = [target.x - eye.x, target.y - eye.y, target.z - eye.z];
    for (const { first, size, lines } of this.pools) {
      const found: { away: number; line: LiftLine; i: number }[] = [];
      for (const { line, index } of lines) {
        for (let i = 0; i < line.carriers; i++) {
          if (seat?.carrier === i && seat.lift === index && seat.kind !== 'cabin') continue;
          if (towed.some((one, n) => n < HELD_BARS && one.lift === index && one.carrier === i)) continue;
          const c = line.carrier(i, clock, this.at);
          const [x, y, z] = [c.x - eye.x, c.y - eye.y, c.z - eye.z];
          const away = Math.hypot(x, y, z);
          // Those behind the eye only while near enough to throw a shadow into view.
          found.push({ away: x * ax + y * ay + z * az < 0 && away > 25 ? away * 8 : away, line, i });
        }
      }
      found.sort((a, b) => a.away - b.away);
      found.slice(0, size).forEach(({ line, i }, n) => hang(line.carrier(i, clock, this.at), out, (first + n) * 16));
    }
    if (lit) for (const { first, size, of } of this.glows) out.copyWithin(first * 16, of * 16, (of + size) * 16);
    if (this.held >= 0)
      towed.slice(0, HELD_BARS).forEach((one, n) =>
        heldFrames(this.lifts[one.lift], view, one, this.at).forEach(({ elements }, i) => out.set(elements, (this.held + i * HELD_BARS + n) * 16)),
      );
    if (seat && seat.carrier >= 0 && seat.kind !== 'cabin') {
      const first = this.ridden[seat.lift]!;
      riddenFrames(this.lifts[seat.lift], view, this.at).forEach(({ elements }, i) => out.set(elements, (first + i) * 16));
    }
    return out;
  }
}

/** For an engine: how finely the other people's figures are cut, and how many of each look are shown at once. */
const PERSON_CELL_M = 0.06;
const OF_EACH_LOOK = 4;

/**
 * The other people on the hill, as numbers for an engine: every look in every stance, `OF_EACH_LOOK` times over, put each
 * frame where `Others.shown` has the nearest. One not in use has a matrix of zeros.
 */
export class OtherPeopleParts {
  readonly parts: PlainMesh[] = [];
  /** How many people to ask `Others.shown` for: more than are drawn, as looks do not come evenly. */
  readonly most = LOOKS.length * OF_EACH_LOOK * 2;

  /** `any`: whether there are people at all; without them there is nothing to send. */
  constructor(any: boolean) {
    if (!any) return;
    const wardrobe = new Wardrobe(PERSON_CELL_M);
    LOOKS.forEach((_, look) => {
      for (let stance = 0; stance < STANCES; stance++) {
        const figure = wardrobe.figure(look, stance);
        for (let i = 0; i < OF_EACH_LOOK; i++) this.parts.push({ id: `other/${look}-${stance}-${i}`, ...figure, roughness: 0.8 });
      }
    });
  }

  transforms({ people }: OthersShown, out = new Float32Array(this.parts.length * 16)): Float32Array {
    out.fill(0);
    if (!this.parts.length) return out;
    const shown = LOOKS.map(() => 0);
    for (const person of people) {
      const look = person.look % LOOKS.length;
      if (shown[look] === OF_EACH_LOOK) continue;
      personFrame(person, out, ((look * STANCES + person.stance) * OF_EACH_LOOK + shown[look]++) * 16);
    }
    return out;
  }
}

/** How many far lamps an engine is given as lights of their own, and how wide each is for how far off it is. */
const FAR_LAMPS = 32;
const FAR_LAMP_WIDE = 0.0022;
/** Metres over which one comes in: nearer, the lamp itself is seen. */
const FAR_LAMP_M = [35, 80] as const;

/**
 * The lamp posts, and what is lit by night (lamps, stations, huts, windows), as numbers for an engine. Declared as moving
 * parts that never move, so they can be changed or put out without the scene being sent again. From far off a lamp is less
 * than a pixel, so the nearest `FAR_LAMPS` of those are each a ball of light that keeps its size on the screen.
 */
export class NightParts {
  readonly parts: PlainMesh[] = [];
  private readonly posts: Point3[];
  private readonly balls: number;

  constructor(hill: Hill, world: Pick<RideWorld, 'lifts' | 'lamps'>) {
    const material = painted();
    for (const [id, geometry] of [['posts', lampPosts(world.lamps)], ['glow', nightGlow(hill, world)]] as const)
      if (geometry) this.parts.push({ id: `night/${id}`, ...readGeometry(geometry, material, null, null), ...(id === 'glow' ? { unlit: true as const } : {}) });
    this.posts = world.lamps.filter(({ kind }) => kind === 'post').map(({ at }) => at);
    this.balls = this.parts.length;
    const ball = readGeometry(new THREE.IcosahedronGeometry(1, 1), { color: new THREE.Color('#fff0d6') } as Coloured, null, null);
    for (let i = 0; i < Math.min(FAR_LAMPS, this.posts.length); i++) this.parts.push({ id: `night/lamp-${i}`, ...ball, unlit: true });
  }

  /** Sixteen numbers for each part: where it was built, or nothing for what is not lit; the far lamps for an eye at `eye`. */
  transforms(lit: boolean, out = new Float32Array(this.parts.length * 16), eye?: Point3): Float32Array {
    out.fill(0);
    for (let i = 0; i < this.balls; i++) {
      if (this.parts[i].unlit && !lit) continue;
      for (const k of [0, 5, 10, 15]) out[i * 16 + k] = 1;
    }
    if (!lit || !eye) return out;
    const [from, to] = FAR_LAMP_M;
    this.posts
      .map((at) => ({ at, away: Math.hypot(at.x - eye.x, at.y - eye.y, at.z - eye.z) }))
      .filter(({ away }) => away > from)
      .sort((a, b) => a.away - b.away)
      .slice(0, this.parts.length - this.balls)
      .forEach(({ at, away }, i) => {
        const wide = away * FAR_LAMP_WIDE * Math.min(1, (away - from) / (to - from));
        const first = (this.balls + i) * 16;
        out[first] = out[first + 5] = out[first + 10] = wide;
        out.set([at.x, at.y, at.z, 1], first + 12);
      });
    return out;
  }
}

/** Both sides of a cloth's numbers: the front, then the back, turned over by `sign`. */
function twice(values: Float32Array, sign: 1 | -1): Float32Array {
  const out = new Float32Array(values.length * 2);
  out.set(values);
  for (let i = 0; i < values.length; i++) out[values.length + i] = values[i] * sign;
  return out;
}

/** A cloth not yet posed lies folded at the rider's feet, with no way round of its own: face it up. */
function faced<T extends { normals: Float32Array }>(mesh: T): T {
  for (let i = 0; i < mesh.normals.length; i += 3)
    if (!mesh.normals[i] && !mesh.normals[i + 1] && !mesh.normals[i + 2]) mesh.normals[i + 1] = 1;
  return mesh;
}
