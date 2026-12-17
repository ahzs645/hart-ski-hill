/**
 * The hard things the rider wears and rides: head, gloves, pack, boots, skis, board and poles. Each is
 * one mesh in the frame of the bone or gear that carries it (`skeleton.ts`): y up, z to the front,
 * x to the rider's left, a limb running down its own -y.
 *
 * The make-up of the boots and bindings (shell, cuff and instep; baseplate, heel cup running up into a
 * leaning highback, two arched straps) follows Cold Smoke (src/08_skier.js `rFoot`), Copyright (c) 2026
 * Huisky, MIT licence: see NOTICE.md. Head, gloves, pack, skis, board and poles are new.
 */

import * as THREE from 'three';
import { rgb, type Cloth } from './palette';
import { capsule, ellipsoid, roundBox, smax, smin, type Field, type P3 } from './sdf';
import { clamp, LEN, mix, smooth, vec } from './skeleton';
import { flat, Solid, sweep } from './solid';

export type GearMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

const TAU = Math.PI * 2;

/** Sole of the boot above the snow, with the gear flat: the ankle is `ANKLE_M` above its base. */
export const ANKLE_M = { skis: 0.146, board: 0.114 } as const;
/** Half the width of the gear under the foot. */
export const HALF_WAIST_M = { skis: 0.045, board: 0.126 } as const;
/** Where the bindings sit on the board, from its middle, and how far each foot is turned out (front, back). */
export const STANCE = { half: 0.265, toes: [0.26, -0.1] } as const;
export const POLE_M = 1.16;

// ---- head ----

const SKULL: P3 = [0, 0.085, 0.012];

/** Head in its own frame: the top of the neck at the origin, the crown 19 cm above. */
export function headMesh(): GearMesh {
  const solid = new Solid();
  const face: Field = (x, y, z) => {
    let d = ellipsoid(x, y, z, SKULL, [0.076, 0.1, 0.096]);
    d = smin(d, ellipsoid(x, y, z, [0, 0.03, 0.042], [0.05, 0.046, 0.05]), 0.04);
    d = smin(d, capsule(x, y, z, [0, 0.085, 0.108], [0, 0.062, 0.12], 0.009, 0.013), 0.02);
    return smin(d, ellipsoid(Math.abs(x), y, z, [0.078, 0.078, 0.004], [0.012, 0.03, 0.02]), 0.01);
  };
  solid.field(face, [-0.1, -0.02, -0.1], [0.1, 0.2, 0.145], 0.0105, (_x, y, z) => rgb('skin', 0.82 + 0.25 * smooth(0.02, 0.12, z) - 0.15 * smooth(0.05, 0.02, y)));
  // The gaiter pulled up over the mouth, with slack under the chin.
  const gaiter: Field = (x, y, z) => {
    let d = ellipsoid(x, y, z, [0, 0.04, 0.03], [0.07, 0.058, 0.077]);
    d = smin(d, capsule(x, y, z, [0, -0.03, -0.004], [0, 0.02, 0.004], 0.066, 0.068), 0.03);
    return smax(d, y - 0.058 - 0.12 * (z - 0.06), 0.01);
  };
  solid.field(gaiter, [-0.1, -0.1, -0.1], [0.1, 0.1, 0.13], 0.0115, (x, y, z) =>
    rgb('gaiter', 0.9 + 0.3 * Math.sin(y * 260 + 9 * x + 3 * Math.sin(z * 40))));
  hat(solid);
  return solid.done('head', 0.88);
}

/** A knitted hat: ribs from the fold up to the crown, the fold turned up in cream. */
function hat(solid: Solid): void {
  const ribs = 34;
  const cols = ribs * 2;
  const shell = (rows: readonly { y: number; r: number }[], depth: number, cloth: Cloth) => {
    const positions: number[] = [];
    const indices: number[] = [];
    const colors: number[] = [];
    rows.forEach(({ y, r }, j) => {
      for (let k = 0; k < cols; k++) {
        const a = (k / cols) * TAU;
        const ridge = k % 2 ? -1 : 1;
        const stitch = j % 2 ? 0.4 : -0.4;
        const out = r * (1 + (depth * (ridge + stitch)) / 0.1);
        // Worn down over the ears and the nape, up off the brow.
        const dip = y < 0.15 ? -0.02 * (1 - Math.cos(a)) * smooth(0.16, 0.08, y) : 0;
        positions.push(Math.sin(a) * out * 0.925, y + dip, 0.006 + Math.cos(a) * out * 1.12);
        colors.push(...rgb(cloth, (ridge > 0 ? 1.06 : 0.66) * (0.94 + 0.08 * stitch)));
        if (j === 0) continue;
        const k1 = (k + 1) % cols;
        const [p, q, s, t] = [(j - 1) * cols + k, (j - 1) * cols + k1, j * cols + k1, j * cols + k];
        indices.push(p, q, s, p, s, t);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    let i = 0;
    solid.add(g, () => [colors[i++], colors[i++], colors[i++]]);
  };
  const dome = [];
  for (let j = 0; j <= 13; j++) {
    const t = j / 13;
    const a = t * Math.PI * 0.5;
    dome.push({ y: 0.12 + 0.088 * Math.sin(a) ** 0.92, r: Math.max(0.0006, 0.095 * Math.cos(a) ** 0.72) });
  }
  shell(dome, 0.0016, 'hat');
  const fold = [[0.094, 0.089], [0.093, 0.0965], [0.1, 0.1], [0.112, 0.1015], [0.124, 0.1015], [0.136, 0.1], [0.145, 0.096], [0.146, 0.089]];
  shell(fold.map(([y, r]) => ({ y, r })), 0.0019, 'hatFold');
}

/** Goggles: a frame round the face, and the strap over the hat. */
export function goggleMeshes(): GearMesh[] {
  const R = 0.112;
  const at = (a: number, y: number, r = R) => vec(Math.sin(a) * r * 0.93, 0.084 + y + 0.006 * Math.cos(a * 2), 0.006 + Math.cos(a) * r * 1.08);
  const reach = 1.12;
  /** Half the height of the lens, lower over the nose. */
  const top = (a: number) => 0.031 * Math.sqrt(Math.max(0.05, 1 - (a / (reach + 0.06)) ** 6));
  const low = (a: number) => -top(a) + 0.011 * Math.exp(-((a / 0.16) ** 2));
  const grid = (cols: number, rows: number, place: (u: number, v: number) => THREE.Vector3) => {
    const positions: number[] = [];
    const indices: number[] = [];
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        positions.push(...place((i / cols) * 2 - 1, j / rows).toArray());
        if (!i || !j) continue;
        const d = j * (cols + 1) + i;
        indices.push(d - cols - 2, d - cols - 1, d, d - cols - 2, d, d - 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  };
  const lens = new Solid().add(
    grid(22, 6, (u, v) => at(u * reach, mix(low(u * reach), top(u * reach), v), R + 0.004 + 0.005 * Math.sin(Math.PI * v))),
    (_x, y) => rgb('lens', 0.65 + 0.7 * smooth(0.05, 0.115, y)),
  );
  const frame = new Solid();
  const rim: THREE.Vector3[] = [];
  for (let i = 0; i <= 26; i++) rim.push(at(mix(-reach, reach, i / 26), top(mix(-reach, reach, i / 26)) + 0.004, R + 0.002));
  for (let i = 26; i >= 0; i--) rim.push(at(mix(-reach, reach, i / 26), low(mix(-reach, reach, i / 26)) - 0.004, R + 0.002));
  rim.push(rim[0].clone(), rim[1].clone());
  frame.bar(rim, 0.0075, 'goggleFrame', 6);
  const strap = new THREE.BufferGeometry();
  const rings = 30;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const a = mix(reach - 0.02, TAU - reach + 0.02, i / rings);
    const back = smooth(1.2, 1.9, Math.min(a, TAU - a));
    const r = R - 0.001;
    for (const [dr, dy] of [[0, -0.017], [0.0035, -0.016], [0.0035, 0.016], [0, 0.017]])
      positions.push(Math.sin(a) * (r + dr) * 0.945, 0.084 + dy + 0.028 * back, 0.006 + Math.cos(a) * (r + dr) * 1.12);
    if (i) for (let k = 0; k < 3; k++) {
      const d = i * 4 + k;
      indices.push(d - 4, d, d + 1, d - 4, d + 1, d - 3);
    }
  }
  strap.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  strap.setIndex(indices);
  strap.computeVertexNormals();
  frame.add(strap, (_x, y, z) => (z < -0.02 && Math.abs(((y * 1000) % 12) - 6) < 1.4 ? rgb('lens', 0.6) : rgb('goggleFrame')));
  return [lens.done('goggle-lens', 0.12, 0.6), frame.done('goggle-frame', 0.55)];
}

// ---- hands ----

/**
 * A glove, its wrist at the origin, fingers down -y, thumb to the front (+z). `grip`: the fingers are
 * closed round a pole that runs along z through the fist; otherwise they hang a little curled.
 */
export function gloveMesh(side: 1 | -1, grip: boolean): GearMesh {
  // Worked out for the left hand: the palm faces -x, towards the body.
  const fingers: { path: P3[]; r: number }[] = [];
  for (let f = 0; f < 4; f++) {
    const z = 0.031 - f * 0.0205;
    const long = [0.95, 1.04, 1, 0.84][f];
    if (grip) {
      const y = -LEN.grip - 0.002 + 0.0015 * f;
      // Round the grip: knuckles outside, fingertips back against the palm.
      const ring = (a: number, r: number): P3 => [-0.006 + Math.cos(a) * r, y - Math.sin(a) * r, z];
      fingers.push({ path: [ring(0.1, 0.031), ring(1.1, 0.032), ring(2.2, 0.03), ring(3.2, 0.028), ring(4, 0.026)], r: 0.0125 });
    } else {
      const root: P3 = [0.006, -0.1, z];
      fingers.push({
        path: [root, [0.005, -0.1 - 0.036 * long, z * 1.06], [-0.008, -0.1 - 0.062 * long, z * 1.06], [-0.026, -0.1 - 0.077 * long, z * 1.04]],
        r: 0.0122,
      });
    }
  }
  const thumb: P3[] = grip
    ? [[-0.012, -0.045, 0.03], [-0.03, -0.072, 0.044], [-0.026, -0.1, 0.046], [-0.006, -0.115, 0.04]]
    : [[-0.01, -0.04, 0.03], [-0.022, -0.075, 0.05], [-0.024, -0.105, 0.056]];
  const chain = (x: number, y: number, z: number, path: P3[], r: number) => {
    let d = 1e3;
    for (let i = 1; i < path.length; i++) d = smin(d, capsule(x, y, z, path[i - 1], path[i], r, r * 0.96), 0.004);
    return d;
  };
  const hand: Field = (x0, y, z) => {
    const x = x0 * side;
    let palm = roundBox(x, y, z, [grip ? 0.008 : 0.002, -0.062, 0.001], [0.019, 0.042, 0.042], 0.017);
    palm = smin(palm, capsule(x, y, z, [0, 0.012, 0], [0, -0.035, 0], 0.036, 0.031), 0.02);
    let d = palm;
    for (const { path, r } of fingers) d = smin(d, chain(x, y, z, path, r), 0.0045);
    d = smin(d, chain(x, y, z, thumb, 0.0135), 0.009);
    // A padded back, and the wrist drawn in.
    d = smin(d, roundBox(x, y, z, [grip ? 0.027 : 0.022, -0.062, 0.001], [0.006, 0.026, 0.032], 0.005), 0.006);
    return d + 0.0025 * Math.exp(-(((y + 0.012) / 0.008) ** 2));
  };
  const lo: P3 = side > 0 ? [-0.06, -0.2, -0.062] : [-0.07, -0.2, -0.062];
  const hi: P3 = side > 0 ? [0.07, 0.055, 0.085] : [0.06, 0.055, 0.085];
  return new Solid()
    .field(hand, lo, hi, 0.0062, (x, y, z) => {
      const inPalm = smooth(-0.002, -0.014, x * side);
      const gap = Math.abs(((z + 0.0407) / 0.0205) % 1 - 0.5) * 2;
      const crease = y < -0.09 && z < 0.042 ? 1 - 0.45 * smooth(0.35, 0, gap) : 1;
      const strap = Math.abs(y + 0.012) < 0.008 ? 0.45 : 1;
      const a = rgb('glove', crease * strap);
      const b = rgb('glovePalm', crease);
      return [mix(a[0], b[0], inPalm), mix(a[1], b[1], inPalm), mix(a[2], b[2], inPalm)];
    })
    .done(`glove-${grip ? 'grip' : 'open'}-${side > 0 ? 'left' : 'right'}`, 0.75);
}

// ---- pack ----

/** The pack, in the chest's frame, lying along the back from the shoulders to the waist. */
export function packMesh(): GearMesh {
  const body: Field = (x, y, z) => {
    let d = roundBox(x, y, z, [0, 0, -0.195], [0.125, 0.19, 0.062], 0.05);
    d = smin(d, ellipsoid(x, y, z, [0, 0.165, -0.185], [0.118, 0.062, 0.07]), 0.03);
    // A seam under the lid, and pulled in where the side straps cross.
    d += 0.005 * Math.exp(-(((y - 0.112) / 0.007) ** 2));
    const waist = Math.exp(-(((y + 0.06) / 0.012) ** 2)) + Math.exp(-(((y - 0.06) / 0.012) ** 2));
    return d + 0.004 * waist * smooth(0.08, 0.115, Math.abs(x));
  };
  const pocket: Field = (x, y, z) => roundBox(x, y, z, [0, -0.055, -0.262], [0.085, 0.1, 0.024], 0.02) + 0.0025 * Math.sin(y * 70 + x * 12);
  const solid = new Solid()
    .field(body, [-0.16, -0.23, -0.29], [0.16, 0.26, -0.1], 0.015, (x, y) => {
      const seam = Math.abs(y - 0.112) < 0.008 ? 0.5 : 1;
      return rgb(Math.abs(x) > 0.108 ? 'packDark' : 'pack', seam * (0.85 + 0.2 * smooth(-0.2, 0.15, y)));
    })
    .field(pocket, [-0.11, -0.18, -0.31], [0.11, 0.07, -0.22], 0.0125, (_x, y) => rgb('pack', 0.82 + 0.16 * smooth(-0.15, 0.04, y)));
  solid.at(0, 0.027, -0.287).box(0.15, 0.006, 0.006, 'webbing', 0.001);
  for (const x of [-0.048, 0.048]) {
    solid.at();
    solid.band([vec(x, 0.2, -0.21), vec(x, 0.185, -0.246), vec(x, 0.14, -0.264), vec(x, 0.09, -0.27), vec(x, 0.05, -0.285)], vec(1, 0, 0), 0.016, 0.004, 'webbing');
    solid.at(x, 0.095, -0.272).box(0.022, 0.026, 0.008, 'buckle');
  }
  for (const s of [-1, 1])
    for (const y of [0.06, -0.06]) {
      solid.at();
      solid.band([vec(s * 0.127, y, -0.14), vec(s * 0.125, y, -0.2), vec(s * 0.112, y, -0.245), vec(s * 0.086, y, -0.264)], vec(0, 1, 0), 0.014, 0.004, 'webbing');
    }
  // The haul loop.
  solid.at().bar([vec(-0.028, 0.2, -0.135), vec(-0.022, 0.232, -0.14), vec(0, 0.24, -0.142), vec(0.022, 0.232, -0.14), vec(0.028, 0.2, -0.135)], 0.005, 'webbing', 5);
  return solid.done('pack', 0.85);
}

// ---- boots ----

/** A ski boot's shell, from the ankle's frame: long, hard and square in the toe, on its sole. */
export function skiShellMesh(): GearMesh {
  const s = -LEN.foot;
  const shell: Field = (x, y, z) => {
    const toe = smooth(0.02, 0.2, z);
    let d = roundBox(x, y, z, [0, s + 0.045, 0.05], [0.051 - 0.006 * toe, 0.045, 0.152], 0.026);
    d = smax(d, y - (0.028 - 0.42 * Math.max(0, z - 0.02)), 0.02);
    d = smin(d, capsule(x, y, z, [0, 0.03, -0.012], [0, -0.01, 0.012], 0.056, 0.058), 0.022);
    return smin(d, capsule(x, y, z, [0, -0.005, 0.03], [0, -0.028, 0.1], 0.043, 0.034), 0.02);
  };
  const solid = new Solid().field(shell, [-0.08, s - 0.02, -0.14], [0.08, 0.11, 0.24], 0.0125, (_x, y) =>
    y < s + 0.02 ? rgb('webbing', 0.6) : rgb('boot', 1 + 0.5 * smooth(-0.04, 0.02, y)));
  for (const z of [-0.085, 0.185]) solid.at(0, s + 0.006, z).box(0.068, 0.022, 0.06, 'webbing');
  // Two buckles across the instep.
  for (const [z, y, w] of [[0.055, 0.016, 0.1], [0.11, -0.018, 0.088]]) {
    const arch = Array.from({ length: 9 }, (_, i) => {
      const a = mix(-1.25, 1.25, i / 8);
      return vec(Math.sin(a) * w * 0.54, y - 0.04 + Math.cos(a) * 0.052, z);
    });
    solid.at().band(arch, vec(0, 0.35, 1), 0.017, 0.006, 'bootLight');
    solid.at(w * 0.46, y - 0.012, z, 0, 0, -0.9).box(0.034, 0.008, 0.022, 'buckle');
  }
  return solid.done('ski-boot-shell', 0.38);
}

/** A ski boot's cuff, from the knee's frame: it leans with the shin and shows under the trousers. */
export function skiCuffMesh(): GearMesh {
  const y0 = -LEN.shin;
  const cuff: Field = (x, y, z) => {
    const d = capsule(x, y, z, [0, y0 + 0.005, 0], [0, y0 + 0.13, 0.004], 0.06, 0.066);
    return smax(d, y - (y0 + 0.135), 0.012);
  };
  const solid = new Solid().field(cuff, [-0.09, y0 - 0.08, -0.09], [0.09, y0 + 0.17, 0.09], 0.014, 'boot');
  for (const y of [0.04, 0.09]) {
    const arch = Array.from({ length: 9 }, (_, i) => {
      const a = mix(-1.4, 1.4, i / 8);
      return vec(Math.sin(a) * 0.066, y0 + y, Math.cos(a) * 0.066 + 0.003);
    });
    solid.band(arch, vec(0, 1, 0), 0.016, 0.006, 'bootLight');
  }
  return solid.done('ski-boot-cuff', 0.38);
}

/** A snowboard boot: soft and round, laced up the front, all one piece to the calf. Its upper is `boardCuffMesh`. */
export function boardBootMesh(): GearMesh {
  const s = -LEN.foot;
  const boot: Field = (x, y, z) => {
    let d = roundBox(x, y, z, [0, s + 0.034, 0.042], [0.053, 0.034, 0.145], 0.032);
    d = smin(d, ellipsoid(x, y, z, [0, s + 0.048, 0.115], [0.054, 0.046, 0.072]), 0.02);
    d = smin(d, capsule(x, y, z, [0, 0.045, -0.014], [0, -0.02, 0.004], 0.062, 0.06), 0.03);
    d = smin(d, capsule(x, y, z, [0, 0, 0.03], [0, -0.03, 0.085], 0.048, 0.042), 0.03);
    // The tread stands out a little from the upper.
    return d + 0.003 * Math.exp(-(((y - (s + 0.026)) / 0.005) ** 2));
  };
  const solid = new Solid().field(boot, [-0.085, s - 0.02, -0.14], [0.085, 0.125, 0.22], 0.0125, (_x, y, z) => {
    if (y < s + 0.024) return rgb('trim', 0.5);
    return rgb(z > 0.125 && y < s + 0.075 ? 'bootLight' : 'boot', 1.1);
  });
  for (let i = 0; i < 5; i++) {
    const z = 0.1 - i * 0.02;
    const y = s + 0.088 + i * 0.017;
    solid.at(0, y, z).bar([vec(-0.026, 0, 0.004), vec(0, 0.008, 0.006), vec(0.026, 0, 0.004)], 0.0028, 'trim', 5);
  }
  return solid.done('board-boot', 0.8);
}

export function boardCuffMesh(): GearMesh {
  const y0 = -LEN.shin;
  const cuff: Field = (x, y, z) => {
    const d = capsule(x, y, z, [0, y0 + 0.01, -0.004], [0, y0 + 0.17, 0], 0.063, 0.07) + 0.002 * Math.sin(y * 150);
    return smax(d, y - (y0 + 0.18), 0.015);
  };
  return new Solid().field(cuff, [-0.09, y0 - 0.08, -0.09], [0.09, y0 + 0.21, 0.09], 0.014, 'boot').done('board-boot-cuff', 0.8);
}

// ---- what is under the feet ----

interface Shape {
  /** From the middle to the tip and to the tail. */
  nose: number;
  tail: number;
  /** Half width at a place along it. */
  half: (z: number) => number;
  /** Height of its base there. */
  rise: (z: number) => number;
  thick: (z: number) => number;
  top: (x: number, z: number) => ReturnType<typeof rgb>;
  /** What is printed on it: shapes of one colour lying on the top sheet, each from `from` to `to` along it. */
  print: { from: number; to: number; rows: number; middle: (z: number) => number; half: (z: number) => number; slant?: number; cloth: Cloth }[];
}

/** A ski or a board: rows of eight points, so the top, the side walls, the steel edge and the base each keep their own light and colour. */
function plank(solid: Solid, { nose, tail, half, rise, thick, top, print }: Shape, rows: number): void {
  const stations = Array.from({ length: rows + 1 }, (_, i) => {
    // Closer together towards the ends, where it curves.
    const t = (i / rows) * 2 - 1;
    const s = Math.sign(t) * (1 - (1 - Math.abs(t)) ** 1.5);
    return s < 0 ? s * tail : s * nose;
  });
  const strip = (from: (z: number, w: number) => THREE.Vector3, to: (z: number, w: number) => THREE.Vector3, cols: number, paint: (x: number, z: number) => ReturnType<typeof rgb>) => {
    const positions: number[] = [];
    const indices: number[] = [];
    stations.forEach((z, r) => {
      const w = half(z);
      const a = from(z, w);
      const b = to(z, w);
      for (let c = 0; c <= cols; c++) {
        positions.push(...a.clone().lerp(b, c / cols).toArray());
        if (!r || !c) continue;
        const d = r * (cols + 1) + c;
        indices.push(d - cols - 2, d - cols - 1, d, d - cols - 2, d, d - 1);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    solid.add(g, (x, _y, z) => paint(x, z));
  };
  const at = (s: number, y: number) => (z: number, w: number) => vec(s * w, rise(z) + y * thick(z), z);
  const bevel = 0.9;
  // Laid so that each strip's front is outside: from the right edge to the left over the top.
  strip(at(bevel, 1), at(-bevel, 1), 10, top);
  strip(at(1, 0.55), at(bevel, 1), 1, (x, z) => top(x * 0.9, z).map((v) => v * 0.75) as unknown as ReturnType<typeof rgb>);
  strip(at(-bevel, 1), at(-1, 0.55), 1, (x, z) => top(x * 0.9, z).map((v) => v * 0.75) as unknown as ReturnType<typeof rgb>);
  strip(at(1, 0), at(1, 0.55), 1, () => rgb('edge'));
  strip(at(-1, 0.55), at(-1, 0), 1, () => rgb('edge'));
  strip(at(-1, 0), at(1, 0), 4, () => rgb('base'));
  for (const { from, to, rows: n, middle, half: wide, slant = 0, cloth } of print) {
    const positions: number[] = [];
    const indices: number[] = [];
    for (let r = 0; r <= n; r++) {
      const z = mix(from, to, r / n);
      for (let c = 0; c <= 4; c++) {
        const x = middle(z) + (1 - c / 2) * wide(z);
        const along = z + slant * x;
        positions.push(x, rise(along) + thick(along) + 0.0012, along);
        if (!r || !c) continue;
        const d = r * 5 + c;
        indices.push(d - 6, d - 5, d, d - 6, d, d - 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    solid.add(g, cloth);
  }
}

/** Rounded off over the last `over` metres of `end`. */
const blunt = (z: number, end: number, over: number, power = 2) =>
  z > end - over ? Math.max(0.02, 1 - ((z - (end - over)) / over) ** power) ** (1 / power) : 1;

/** A ski, its boot's middle over the origin: waist under the boot, a wide upturned tip and a blunter tail. */
export function skiMesh(side: 1 | -1): GearMesh {
  const solid = new Solid();
  const nose = 0.92;
  const tail = 0.78;
  plank(solid, {
    nose, tail,
    half: (z) => (0.041 + 0.02 * smooth(0.05, 0.7, z) + 0.013 * smooth(-0.05, -0.65, z)) * blunt(z, nose, 0.17) * blunt(-z, tail, 0.07, 3),
    rise: (z) => 0.1 * smooth(0.6, 0.96, z) ** 1.7 + 0.018 * smooth(0.66, 0.8, -z) ** 2,
    thick: (z) => mix(0.019, 0.009, smooth(0.12, 0.7, Math.abs(z))),
    top: () => rgb('deck'),
    print: [
      { from: 0.2, to: 0.6, rows: 12, middle: () => side * 0.02, half: (z) => 0.007 * (1 - 0.5 * smooth(0.5, 0.6, z)), cloth: 'deckStripe' },
      { from: 0.64, to: 0.7, rows: 5, middle: () => 0, half: () => 0.05, slant: side * 0.5, cloth: 'deckStripe' },
      { from: 0.72, to: 0.738, rows: 2, middle: () => 0, half: () => 0.046, slant: side * 0.5, cloth: 'deckStripe' },
      { from: -0.58, to: -0.28, rows: 6, middle: () => 0, half: () => 0.018, cloth: 'deckStripe' },
    ],
  }, 40);
  // The binding: toe piece, heel piece with its lever, the brake's arms, on a plate.
  solid.at(0, 0.027, 0.01).box(0.066, 0.016, 0.42, 'binding');
  solid.at(0, 0.052, 0.21).box(0.074, 0.04, 0.085, 'binding');
  solid.at(0, 0.073, 0.232).box(0.05, 0.014, 0.05, 'bootLight');
  solid.at(0, 0.058, -0.135).box(0.072, 0.05, 0.09, 'binding');
  solid.at(0, 0.093, -0.168, 0, 0.55).box(0.036, 0.013, 0.085, 'buckle');
  for (const x of [-0.047, 0.047]) solid.at(x, 0.036, -0.08, 0, 0.22).box(0.006, 0.007, 0.15, 'buckle');
  return solid.done(side > 0 ? 'ski-left' : 'ski-right', 0.4);
}

/** The board, its middle at the origin, with both bindings. */
export function boardMesh(): GearMesh {
  const solid = new Solid();
  const nose = 0.785;
  const tail = 0.775;
  plank(solid, {
    nose, tail,
    half: (z) => (0.1235 + 0.026 * smooth(0, 0.58, Math.abs(z))) * blunt(Math.abs(z), z > 0 ? nose : tail, 0.2, 2.3),
    rise: (z) => 0.085 * smooth(0.55, 0.84, Math.abs(z)) ** 1.6,
    thick: (z) => mix(0.013, 0.009, smooth(0.45, 0.75, Math.abs(z))),
    top: (_x, z) => rgb('deck', 0.94 + 0.1 * smooth(-0.8, 0.8, z)),
    // A long leaf down the middle and two bands across the nose.
    print: [
      {
        from: -0.53, to: 0.49, rows: 34, middle: (z) => -0.02 * Math.sin(z * 4),
        half: (z) => 0.056 * Math.sqrt(Math.max(0, 1 - ((z + 0.02) / 0.512) ** 2)), cloth: 'deckStripe',
      },
      { from: 0.575, to: 0.612, rows: 3, middle: () => 0, half: () => 0.122, slant: 0.35, cloth: 'deckStripe' },
      { from: 0.632, to: 0.645, rows: 2, middle: () => 0, half: () => 0.108, slant: 0.35, cloth: 'deckStripe' },
    ],
  }, 44);
  for (const i of [0, 1]) binding(solid, i === 0 ? STANCE.half : -STANCE.half, STANCE.toes[i]);
  return solid.done('board', 0.42);
}

/** One snowboard binding: baseplate, heel cup and highback, ankle and toe straps with their ratchets. */
function binding(solid: Solid, z0: number, toes: number): void {
  // Its front faces the toe edge, turned towards the nose by `toes`.
  const yaw = -Math.PI / 2 + toes;
  solid.at(0, 0, z0, yaw);
  const add = (make: (s: Solid) => void) => {
    solid.at(0, 0, z0, yaw);
    make(solid);
  };
  const plate = new THREE.CylinderGeometry(0.052, 0.054, 0.012, 22).scale(1, 1, 1).translate(0, 0.019, 0.005);
  add((s) => s.add(flat(new THREE.BoxGeometry(0.128, 0.016, 0.25).translate(0, 0.021, 0.02)), 'binding').add(plate, 'bootLight'));
  const back = (y: number, spreadBy: number, n = 12) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = mix(-spreadBy, spreadBy, i / n) + Math.PI;
      const r = 0.074 + 0.036 * smooth(0.09, 0.17, y);
      // Leaning forward with the boot.
      return vec(Math.sin(a) * r * 0.94, y, -0.03 + Math.cos(a) * r * 0.97 + 0.1 * Math.max(0, y - 0.06));
    });
  const shell = (rows: [number, number][], cloth: Cloth) => {
    const rings = rows.map(([y, s]) => {
      const outer = back(y, s);
      const inner = outer.map((p) => p.clone().add(vec(-p.x * 0.09, 0, (-0.03 - p.z) * 0.09)));
      return [...outer, ...inner.reverse()];
    });
    add((s) => s.add(flat(sweep(rings)), cloth));
  };
  shell([[0.02, 1.5], [0.05, 1.5], [0.085, 1.35], [0.1, 1.2]], 'bootLight');
  shell([[0.1, 1.05], [0.15, 0.95], [0.2, 0.86], [0.24, 0.74], [0.262, 0.56], [0.272, 0.32]], 'binding');
  for (const x of [-0.063, 0.063]) {
    const rail = flat(new THREE.BoxGeometry(0.009, 0.05, 0.13).translate(x, 0.045, 0.0));
    add((s) => s.add(rail, 'binding'));
  }
  const strap = (from: THREE.Vector3, over: number, w: number, width: number, tilt: number) => {
    const path = Array.from({ length: 13 }, (_, i) => {
      const a = mix(-Math.PI / 2, Math.PI / 2, i / 12);
      return vec(Math.sin(a) * w, from.y + Math.cos(a) ** 0.75 * over, from.z + tilt * Math.cos(a) * over);
    });
    add((s) => s.band(path, vec(0, tilt * -1, 1), width, 0.011, 'binding'));
    const ratchet = new THREE.BoxGeometry(0.014, 0.026, width * 0.8);
    ratchet.translate(w * 0.985, from.y + over * 0.55, from.z + tilt * over * 0.4);
    add((s) => s.add(flat(ratchet), 'buckle'));
  };
  strap(vec(0, 0.075, 0.03), 0.083, 0.072, 0.052, 0.35);
  strap(vec(0, 0.048, 0.125), 0.07, 0.066, 0.034, 0.1);
}

/** A pole, its grip through the fist at the origin, the tip down -z. */
export function poleMesh(): GearMesh {
  const line = (z: number) => vec(0, 0, z);
  const solid = new Solid();
  solid.bar([line(0.078), line(0.07), line(0.052), line(0.03), line(0), line(-0.04), line(-0.06)], (t) => [0.006, 0.017, 0.0175, 0.0135, 0.0145, 0.014, 0.012][Math.round(t * 6)], 'webbing', 9);
  solid.bar([line(-0.06), line(-0.5), line(-POLE_M + 0.075)], (t) => mix(0.0085, 0.0062, t), 'pole', 7);
  solid.bar([line(-0.62), line(-0.78)], 0.0082, 'deck', 7);
  solid.bar([line(-POLE_M + 0.09), line(-POLE_M + 0.082), line(-POLE_M + 0.072), line(-POLE_M + 0.066)], (t) => [0.01, 0.044, 0.046, 0.012][Math.round(t * 3)], 'webbing', 12);
  solid.bar([line(-POLE_M + 0.07), line(-POLE_M)], (t) => mix(0.006, 0.002, t), 'buckle', 6);
  // The strap round the wrist.
  solid.band([vec(0, 0.01, 0.06), vec(0.01, 0.045, 0.05), vec(0, 0.08, 0.02), vec(-0.012, 0.085, -0.01)], vec(1, 0, 0), 0.018, 0.0025, 'trim');
  return solid.done('pole', 0.5);
}

/** How far a tip can be from a hand's grip and still touch what is `drop` below it. */
export const poleReach = (drop: number) => Math.sqrt(Math.max(0, POLE_M * POLE_M - clamp(drop, 0, POLE_M) ** 2));
