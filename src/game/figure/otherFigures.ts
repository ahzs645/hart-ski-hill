/**
 * The figures of the other people on the hill: the rider's own figure, posed once for each stance, dressed in other
 * colours and simplified, so that dozens can be drawn. Each stance is made when it is first asked for.
 */

import * as THREE from 'three';
import { partsOf } from '../plainMesh';
import { Rider, type Gear } from '../rider';
import { LEANS, SITTING, STAND, TOWED } from '../world/others';
import { rgb, type Cloth, type Rgb } from './palette';

type Outfit = Partial<Record<Cloth, string>>;
/** What people come in: gear, and the colours of what the rider's own outfit names. */
export const LOOKS: readonly { gear: Gear; outfit: Outfit }[] = [
  { gear: 'skis', outfit: { jacket: '#b3372f', trousers: '#262b34', trousersDark: '#1c2028', gaiter: '#1c2028', hat: '#2d4463', hatFold: '#e9dcc3', glove: '#262b34' } },
  { gear: 'skis', outfit: { jacket: '#d9a02b', trousers: '#39444f', trousersDark: '#2b343d', gaiter: '#2b343d', hat: '#7d2d2d', hatFold: '#d9a02b', glove: '#2b343d' } },
  { gear: 'board', outfit: { jacket: '#4c7a3f', trousers: '#5b4d40', trousersDark: '#463b31', gaiter: '#463b31', hat: '#d8a23c', hatFold: '#463b31', glove: '#463b31', deck: '#3b6fa8', deckStripe: '#e9dcc3' } },
  { gear: 'skis', outfit: { jacket: '#2f5fa5', trousers: '#20252d', trousersDark: '#181c22', gaiter: '#181c22', hat: '#e6e1d6', hatFold: '#2f5fa5', glove: '#20252d' } },
  { gear: 'skis', outfit: { jacket: '#e4dfd6', trousers: '#74305a', trousersDark: '#5a2546', gaiter: '#5a2546', hat: '#31517a', hatFold: '#e4dfd6', glove: '#74305a' } },
  { gear: 'board', outfit: { jacket: '#6b4b91', trousers: '#2c3038', trousersDark: '#21242b', gaiter: '#21242b', hat: '#cfd6df', hatFold: '#6b4b91', glove: '#21242b', deck: '#c8473a', deckStripe: '#20242a' } },
];

/** The colours that change, and those near them that must not be taken for one. */
const NAMES: readonly Cloth[] = ['jacket', 'trousers', 'trousersDark', 'gaiter', 'hat', 'hatFold', 'glove', 'deck', 'deckStripe', 'skin', 'lens', 'goggleFrame', 'boot', 'pole', 'edge', 'base'];

export interface FigureMesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

/** One stance of one kind of gear, with what each of its corners is made of, to be coloured for a look. */
interface Cut extends FigureMesh {
  cloth: Int8Array;
  shade: Float32Array;
  /** The colour of what no outfit changes. */
  own: Float32Array;
}

/** How a person holds still in a stance, as the ride would say it. */
function posed(gear: Gear, stance: number): Rider {
  const rider = new Rider();
  rider.setGear(gear);
  const lift = stance === TOWED ? 'tow' : stance === SITTING ? 'chair' : null;
  rider.update(
    {
      x: 0, y: 0, z: 0, heading: 0, normal: new THREE.Vector3(0, 1, 0),
      speed: stance === STAND || lift ? 0 : 9, climb: 0,
      lean: stance < LEANS ? (stance / (LEANS - 1)) * 2 - 1 : 0,
      tuck: 0, windup: 0, slide: 0, plough: 0, backwards: false, spin: 0, push: 0, fallen: false, grounded: true,
      grabbing: false, wing: false, suit: false, lying: false, onLift: lift !== null,
      seat: lift ? { kind: lift, lift: 0, carrier: 0, bar: 0 } : undefined,
    },
    0,
  );
  return rider;
}

/** Which of the outfit's colours a corner has, and how light or dark it is of it. */
function clothOf(c: Rgb): { cloth: number; shade: number } {
  const long = Math.hypot(...c) || 1e-6;
  let best = { cloth: -1, shade: 1 };
  let least = 0.0025;
  NAMES.forEach((name, i) => {
    const base = rgb(name);
    const of = Math.hypot(...base);
    const shade = long / of;
    if (shade < 0.45 || shade > 1.7) return;
    const off = (c[0] / long - base[0] / of) ** 2 + (c[1] / long - base[1] / of) ** 2 + (c[2] / long - base[2] / of) ** 2 + 0.0008 * Math.log(shade) ** 2;
    if (off < least) [best, least] = [{ cloth: i, shade }, off];
  });
  return best;
}

/** The figure in one mesh, its corners gathered into cells `cellM` across: those facing one way, of one cloth, become one. */
function cut(gear: Gear, stance: number, cellM: number): Cut {
  const { group } = posed(gear, stance);
  const cells = new Map<string, number>();
  const sums: number[][] = [];
  const triangles: number[] = [];
  const seen = new Set<string>();
  for (const { object, mesh } of partsOf(group, false, 0.03)) {
    if (object.name === 'pack') continue;
    const { positions: p, normals: n, colors: c, indices } = mesh;
    const known = new Map<string, ReturnType<typeof clothOf>>();
    const own = new Int32Array(p.length / 3);
    for (let i = 0; i < own.length; i++) {
      const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
      const [nx, ny, nz] = [n[i * 3], n[i * 3 + 1], n[i * 3 + 2]];
      const colour: Rgb = [c[i * 3], c[i * 3 + 1], c[i * 3 + 2]];
      const named = colour.map((v) => v.toFixed(3)).join();
      let of = known.get(named);
      if (!of) known.set(named, (of = clothOf(colour)));
      const [ox, oy, oz] = [Math.abs(nx), Math.abs(ny), Math.abs(nz)];
      const side = ox > oy && ox > oz ? (nx > 0 ? 0 : 1) : oy > oz ? (ny > 0 ? 2 : 3) : nz > 0 ? 4 : 5;
      const key = `${Math.floor(x / cellM)},${Math.floor(y / cellM)},${Math.floor(z / cellM)},${side},${of.cloth}`;
      let cell = cells.get(key);
      if (cell === undefined) {
        cell = sums.length;
        cells.set(key, cell);
        sums.push([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, of.cloth]);
      }
      own[i] = cell;
      const sum = sums[cell];
      [x, y, z, nx, ny, nz, ...colour, of.shade, 1].forEach((v, k) => (sum[k] += v));
    }
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, d] = [own[indices[i]], own[indices[i + 1]], own[indices[i + 2]]];
      if (a === b || b === d || a === d) continue;
      const least = Math.min(a, b, d);
      const key = least === a ? `${a},${b},${d}` : least === b ? `${b},${d},${a}` : `${d},${a},${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      triangles.push(a, b, d);
    }
  }
  const count = sums.length;
  const out: Cut = {
    positions: new Float32Array(count * 3),
    normals: new Float32Array(count * 3),
    own: new Float32Array(count * 3),
    cloth: Int8Array.from(sums, (sum) => sum[11]),
    shade: Float32Array.from(sums, (sum) => sum[9] / sum[10]),
    indices: Uint32Array.from(triangles),
  };
  sums.forEach((sum, i) => {
    const long = Math.hypot(sum[3], sum[4], sum[5]) || 1;
    for (let k = 0; k < 3; k++) {
      out.positions[i * 3 + k] = sum[k] / sum[10];
      out.normals[i * 3 + k] = sum[3 + k] / long;
      out.own[i * 3 + k] = sum[6 + k] / sum[10];
    }
  });
  return out;
}

/** Every figure at one fineness, made as they are asked for and kept. */
export class Wardrobe {
  private readonly cuts = new Map<string, Cut>();
  private readonly dyed = new Map<string, Float32Array>();

  constructor(private readonly cellM: number) {}

  has(look: number, stance: number): boolean {
    return this.cuts.has(`${LOOKS[look].gear}-${stance}`);
  }

  /** The mesh shared by every look with the same gear, and this look's colours. */
  figure(look: number, stance: number): FigureMesh & { colors: Float32Array } {
    const { gear, outfit } = LOOKS[look];
    const key = `${gear}-${stance}`;
    let made = this.cuts.get(key);
    if (!made) this.cuts.set(key, (made = cut(gear, stance, this.cellM)));
    const { positions, normals, indices, cloth, shade, own } = made;
    let colors = this.dyed.get(`${look}-${stance}`);
    if (!colors) {
      colors = own.slice();
      const paints = NAMES.map((name) => (outfit[name] ? new THREE.Color(outfit[name]).toArray() : null));
      for (let i = 0; i < cloth.length; i++) {
        const paint = cloth[i] < 0 ? null : paints[cloth[i]];
        if (paint) for (let k = 0; k < 3; k++) colors[i * 3 + k] = Math.min(1, paint[k] * shade[i]);
      }
      this.dyed.set(`${look}-${stance}`, colors);
    }
    return { positions, normals, indices, colors };
  }
}
