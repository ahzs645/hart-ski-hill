/**
 * Solid shapes as distance fields, and the mesher that turns one into triangles.
 * Ported to TypeScript and cut down from Cold Smoke (src/06_sdfmesh.js, src/08_skier.js `buildBody`),
 * Copyright (c) 2026 Huisky, MIT licence: see NOTICE.md.
 */

export type Field = (x: number, y: number, z: number) => number;
export type P3 = readonly [number, number, number];

/** The nearer of two shapes, run together softly over `k` metres. */
export function smin(a: number, b: number, k: number): number {
  const d = a - b;
  const h = k - (d < 0 ? -d : d);
  const m = a < b ? a : b;
  return h > 0 ? m - (h * h) / (4 * k) : m;
}

export function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

export function ellipsoid(x: number, y: number, z: number, c: P3, r: P3): number {
  const px = (x - c[0]) / r[0];
  const py = (y - c[1]) / r[1];
  const pz = (z - c[2]) / r[2];
  const k0 = Math.sqrt(px * px + py * py + pz * pz);
  const ax = px / r[0];
  const ay = py / r[1];
  const az = pz / r[2];
  const k1 = Math.sqrt(ax * ax + ay * ay + az * az);
  return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(r[0], r[1], r[2]);
}

/** A rounded limb from `a` to `b`, `ra` thick at one end and `rb` at the other. */
export function capsule(x: number, y: number, z: number, a: P3, b: P3, ra: number, rb: number): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const px = x - a[0];
  const py = y - a[1];
  const pz = z - a[2];
  let h = (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz);
  h = h < 0 ? 0 : h > 1 ? 1 : h;
  const ex = px - dx * h;
  const ey = py - dy * h;
  const ez = pz - dz * h;
  return Math.sqrt(ex * ex + ey * ey + ez * ez) - (ra + (rb - ra) * h);
}

/** A box with half sizes `h`, its edges rounded by `r`. */
export function roundBox(x: number, y: number, z: number, c: P3, h: P3, r: number): number {
  const qx = Math.abs(x - c[0]) - h[0] + r;
  const qy = Math.abs(y - c[1]) - h[1] + r;
  const qz = Math.abs(z - c[2]) - h[2] + r;
  const ax = qx > 0 ? qx : 0;
  const ay = qy > 0 ? qy : 0;
  const az = qz > 0 ? qz : 0;
  const m = Math.max(qx, qy, qz);
  return Math.sqrt(ax * ax + ay * ay + az * az) + (m < 0 ? m : 0) - r;
}

/** An upright tube of oval section, its half widths changing from `y0` to `y1`. */
export function ovalTube(
  x: number, y: number, z: number, y0: number, y1: number, ax0: number, az0: number, ax1: number, az1: number,
): number {
  let t = (y - y0) / (y1 - y0);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const rx = ax0 + (ax1 - ax0) * t;
  const rz = az0 + (az1 - az0) * t;
  const px = x / rx;
  const py = (y - (y0 + (y1 - y0) * t)) / rz;
  const pz = z / rz;
  const k0 = Math.sqrt(px * px + py * py + pz * pz);
  const k1 = Math.sqrt((px / rx) ** 2 + (py / rz) ** 2 + (pz / rz) ** 2);
  return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, rz);
}

const EDGES = [[0, 1], [1, 3], [2, 3], [0, 2], [4, 5], [5, 7], [6, 7], [4, 6], [0, 4], [1, 5], [2, 6], [3, 7]];
const STRIDE = 4;

/**
 * Triangles on the surface of a field inside a box (surface nets): one vertex for each `cell` the
 * surface passes through. The field is read on a coarse grid first and finely only near the surface.
 */
export function meshField(f: Field, lo: P3, hi: P3, cell: number): { positions: number[]; normals: number[]; indices: number[] } {
  const count = (d: number) => Math.ceil((hi[d] - lo[d]) / cell / STRIDE) * STRIDE + 1;
  const nx = count(0);
  const ny = count(1);
  const nz = count(2);
  const layer = nx * ny;
  const values = new Float32Array(layer * nz).fill(NaN);
  const X = (i: number) => lo[0] + i * cell;
  const Y = (j: number) => lo[1] + j * cell;
  const Z = (k: number) => lo[2] + k * cell;
  for (let k = 0; k < nz; k += STRIDE)
    for (let j = 0; j < ny; j += STRIDE)
      for (let i = 0; i < nx; i += STRIDE) values[i + j * nx + k * layer] = f(X(i), Y(j), Z(k));
  const near = STRIDE * cell * 1.75;
  for (let k = 0; k < nz - 1; k += STRIDE)
    for (let j = 0; j < ny - 1; j += STRIDE)
      for (let i = 0; i < nx - 1; i += STRIDE) {
        let least = 1e9;
        for (let c = 0; c < 8; c++) {
          const v = values[i + (c & 1) * STRIDE + (j + ((c >> 1) & 1) * STRIDE) * nx + (k + (c >> 2) * STRIDE) * layer];
          least = Math.min(least, Math.abs(v));
        }
        if (least > near) continue;
        for (let c = k; c <= k + STRIDE; c++)
          for (let b = j; b <= j + STRIDE; b++)
            for (let a = i; a <= i + STRIDE; a++) {
              const o = a + b * nx + c * layer;
              if (Number.isNaN(values[o])) values[o] = f(X(a), Y(b), Z(c));
            }
      }

  const vertexOf = new Int32Array(layer * nz).fill(-1);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const corner = new Float32Array(8);
  const e = cell * 0.5;
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const o = i + j * nx + k * layer;
        let mask = 0;
        let known = true;
        for (let c = 0; c < 8; c++) {
          const v = values[o + (c & 1) + ((c >> 1) & 1) * nx + (c >> 2) * layer];
          if (Number.isNaN(v)) {
            known = false;
            break;
          }
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (!known || mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (const [a, b] of EDGES) {
          if (corner[a] < 0 === corner[b] < 0) continue;
          const t = corner[a] / (corner[a] - corner[b]);
          sx += (a & 1) + ((b & 1) - (a & 1)) * t;
          sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
          sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
          n++;
        }
        const x = X(i + sx / n);
        const y = Y(j + sy / n);
        const z = Z(k + sz / n);
        // The normal from the field, and one step along it onto the surface.
        const a = f(x + e, y - e, z - e);
        const b = f(x - e, y - e, z + e);
        const c = f(x - e, y + e, z - e);
        const d = f(x + e, y + e, z + e);
        const gx = a - b - c + d;
        const gy = -a - b + c + d;
        const gz = -a + b - c + d;
        const l = Math.hypot(gx, gy, gz) || 1;
        const off = Math.max(-e, Math.min(e, (a + b + c + d) / 4)) * 0.8 * Math.min(1, l / (4 * e));
        vertexOf[o] = positions.length / 3;
        positions.push(x - (gx / l) * off, y - (gy / l) * off, z - (gz / l) * off);
        normals.push(gx / l, gy / l, gz / l);
      }

  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) indices.push(a, c, b, a, d, c);
    else indices.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const o = i + j * nx + k * layer;
        const v0 = values[o];
        if (Number.isNaN(v0)) continue;
        const inside = v0 < 0;
        const crosses = (v: number) => !Number.isNaN(v) && v < 0 !== inside;
        if (crosses(values[o + 1])) quad(vertexOf[o - nx - layer], vertexOf[o - layer], vertexOf[o], vertexOf[o - nx], !inside);
        if (crosses(values[o + nx])) quad(vertexOf[o - 1 - layer], vertexOf[o - 1], vertexOf[o], vertexOf[o - layer], !inside);
        if (crosses(values[o + layer])) quad(vertexOf[o - 1 - nx], vertexOf[o - nx], vertexOf[o], vertexOf[o - 1], !inside);
      }
  return { positions, normals, indices };
}
