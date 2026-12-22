/**
 * This project's own trees, built from a few numbers each: conifers with drooping boughs in
 * tiers (spruce, fir, pine, cedar, hemlock and a narrow young spire) and a bare birch. They need no files.
 */

import * as THREE from 'three';

export interface TreeModel {
  id: 'spruce' | 'fir' | 'pine' | 'cedar' | 'hemlock' | 'spire' | 'birch';
  /** Full detail, for trees near the rider. */
  geometry: THREE.BufferGeometry;
  /** A few faces, for all the others. */
  farGeometry: THREE.BufferGeometry;
}

type Point = readonly [number, number, number];
type Colour = readonly [number, number, number];

/** A repeatable roll of the dice, so the same tree is built every time. */
function dice(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

class Faces {
  private readonly positions: number[] = [];
  private readonly colours: number[] = [];
  private readonly snow: number[] = [];

  /** `snow` is how high the snow lies at each corner; the shader draws its edge at about 0.26. */
  add(points: readonly [Point, Point, Point], colour: Colour, snow: readonly [number, number, number] | null): void {
    points.forEach((p, i) => {
      this.positions.push(...p);
      this.colours.push(...colour);
      this.snow.push(snow ? snow[i] : 0, snow ? 1 : 0);
    });
  }

  /** A tapering limb with three or more sides. */
  limb(from: Point, to: Point, r0: number, r1: number, sides: number, colour: Colour): void {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const along = b.clone().sub(a).normalize();
    const u = new THREE.Vector3(Math.abs(along.y) > 0.9 ? 1 : 0, Math.abs(along.y) > 0.9 ? 0 : 1, 0).cross(along).normalize();
    const v = along.clone().cross(u);
    const at = (centre: THREE.Vector3, r: number, i: number): Point => {
      const t = (i / sides) * Math.PI * 2;
      const p = centre.clone().addScaledVector(u, Math.cos(t) * r).addScaledVector(v, Math.sin(t) * r);
      return [p.x, p.y, p.z];
    };
    for (let i = 0; i < sides; i++) {
      this.add([at(a, r0, i), at(a, r0, i + 1), at(b, r1, i + 1)], colour, null);
      this.add([at(a, r0, i), at(b, r1, i + 1), at(b, r1, i)], colour, null);
    }
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colours, 3));
    geometry.setAttribute('aSnow', new THREE.Float32BufferAttribute(this.snow, 2));
    geometry.computeVertexNormals();
    return geometry;
  }
}

interface ConiferShape {
  seed: number;
  heightM: number;
  /** Reach of the lowest boughs. */
  spreadM: number;
  /** Bare trunk under them. */
  trunkM: number;
  tiers: number;
  boughs: number;
  needles: Colour;
  bark?: Colour;
  /** How far the tips hang below where a spruce's would, in tiers. */
  droop?: number;
  /** How far the leader nods over to one side, metres. */
  nodM?: number;
  /** How much wider the foot of the trunk is than a spruce's. */
  flare?: number;
}

const BARK: Colour = [0.075, 0.045, 0.03];
const BIRCH: Colour = [0.42, 0.39, 0.36];

function conifer(shape: ConiferShape, tiers: number, boughs: number, under: boolean): THREE.BufferGeometry {
  const { heightM, spreadM, trunkM, needles, bark = BARK, droop = 0, nodM = 0, flare = 1 } = shape;
  const roll = dice(shape.seed);
  const faces = new Faces();
  faces.limb([0, 0, 0], [0, heightM * 0.6, 0], heightM * 0.022 * flare, heightM * 0.008, under ? 6 : 3, bark);
  const dark: Colour = [needles[0] * 0.5, needles[1] * 0.5, needles[2] * 0.55];
  const step = (heightM - trunkM) / (tiers + 0.6);
  for (let t = 0; t < tiers; t++) {
    const share = t / tiers;
    const base = trunkM + step * t;
    // Every tier reaches up under the one above it, so no gap shows between them.
    const peak = t === tiers - 1 ? heightM : base + step * 2.1;
    const reach = spreadM * Math.pow(1 - share, 0.85) * (0.92 + roll() * 0.16) + 0.12;
    const turn = roll() * Math.PI;
    const ring = Array.from({ length: boughs }, (_, i) => {
      const angle = turn + ((i + (roll() - 0.5) * 0.35) / boughs) * Math.PI * 2;
      const long = reach * (0.82 + roll() * 0.3);
      const gap = turn + ((i + 0.5) / boughs) * Math.PI * 2;
      const tip: Point = [Math.sin(angle) * long, base - step * (0.1 + droop + roll() * 0.3), Math.cos(angle) * long];
      const notch: Point = [Math.sin(gap) * reach * 0.6, base + step * 0.42, Math.cos(gap) * reach * 0.6];
      return { tip, notch };
    });
    const top: Point = [t === tiers - 1 ? nodM : 0, peak, 0];
    const core: Point = [0, base + step * 0.5, 0];
    const load = 0.62 + roll() * 0.16;
    ring.forEach(({ tip, notch }, i) => {
      const before = ring[(i + boughs - 1) % boughs].notch;
      const shade = 0.85 + roll() * 0.35;
      const green: Colour = [needles[0] * shade, needles[1] * shade, needles[2] * shade];
      faces.add([top, before, tip], green, [load, 0.2, 0.02]);
      faces.add([top, tip, notch], green, [load, 0.02, 0.2]);
      if (under) {
        faces.add([core, tip, before], dark, null);
        faces.add([core, notch, tip], dark, null);
      }
    });
  }
  return faces.geometry();
}

function birch(heightM: number, seed: number, branches: number, sides: number): THREE.BufferGeometry {
  const roll = dice(seed);
  const faces = new Faces();
  const lean = 0.35;
  faces.limb([0, 0, 0], [lean * 0.4, heightM * 0.55, 0], 0.13, 0.085, sides + 1, BIRCH);
  faces.limb([lean * 0.4, heightM * 0.55, 0], [lean, heightM, 0.1], 0.085, 0.015, sides, BIRCH);
  for (let i = 0; i < branches; i++) {
    const share = 0.32 + 0.6 * ((i + roll() * 0.6) / branches);
    const y = heightM * share;
    const angle = i * 2.4 + roll();
    const long = heightM * 0.3 * (1.1 - share) + 0.5;
    const x = lean * share;
    const end: Point = [x + Math.sin(angle) * long, y + long * 1.15, Math.cos(angle) * long];
    faces.limb([x, y, 0], end, 0.04, 0.012, sides, BARK);
    const twig = angle + 0.9;
    const from: Point = [x + Math.sin(angle) * long * 0.5, y + long * 0.57, Math.cos(angle) * long * 0.5];
    faces.limb(from, [from[0] + Math.sin(twig) * long * 0.45, from[1] + long * 0.6, from[2] + Math.cos(twig) * long * 0.45], 0.022, 0.008, 3, BARK);
  }
  return faces.geometry();
}

const CONIFERS: Record<Exclude<TreeModel['id'], 'birch'>, ConiferShape> = {
  spruce: { seed: 7, heightM: 9.5, spreadM: 1.9, trunkM: 0.7, tiers: 9, boughs: 9, needles: [0.034, 0.072, 0.05] },
  fir: { seed: 41, heightM: 9.5, spreadM: 2.1, trunkM: 1.2, tiers: 7, boughs: 8, needles: [0.045, 0.078, 0.042] },
  // Lodgepole pine: a long bare stem, slim beside its crown, which is short and thin.
  pine: { seed: 27, heightM: 9.5, spreadM: 1.6, trunkM: 3.3, tiers: 6, boughs: 7, needles: [0.058, 0.08, 0.036], bark: [0.11, 0.066, 0.042], flare: 0.6 },
  // Western redcedar: broad and full to the ground, its sprays hanging, on a flared red-brown trunk.
  cedar: { seed: 58, heightM: 9.5, spreadM: 2.3, trunkM: 0.75, tiers: 8, boughs: 11, needles: [0.062, 0.088, 0.032], bark: [0.13, 0.06, 0.036], droop: 0.55, flare: 1.7 },
  // Western hemlock: fine, open tiers and a leader that nods.
  hemlock: { seed: 71, heightM: 9.5, spreadM: 1.9, trunkM: 1, tiers: 11, boughs: 7, needles: [0.036, 0.076, 0.062], droop: 0.25, nodM: 0.55 },
  spire: { seed: 93, heightM: 6, spreadM: 1.05, trunkM: 0.35, tiers: 7, boughs: 7, needles: [0.04, 0.085, 0.055] },
};

export function ownTrees(): TreeModel[] {
  const conifers = (['spruce', 'fir', 'pine', 'cedar', 'hemlock', 'spire'] as const).map((id): TreeModel => {
    const shape = CONIFERS[id];
    return { id, geometry: conifer(shape, shape.tiers, shape.boughs, true), farGeometry: conifer(shape, 4, 5, false) };
  });
  return [...conifers, { id: 'birch', geometry: birch(9, 19, 13, 4), farGeometry: birch(9, 19, 5, 3) }];
}
