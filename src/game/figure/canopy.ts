/** What the rider flies with: the ram-air wing on its lines, and the cloth of the wingsuit. */

import * as THREE from 'three';
import { OUTFIT, rgb, type Cloth } from './palette';
import { BONE, LEN, mix, vec, type Frame, type Joints } from './skeleton';

/** A small ram-air wing overhead: arched, with a seam between cells, its middle line at the origin. */
export function wingModel() {
  const group = new THREE.Group();
  const cells = 14;
  const positions: number[] = [];
  const colors: number[] = [];
  const bands: Cloth[] = ['trim', 'hat', 'deck', 'jacket'];
  const at = (u: number, v: number, top: number) => {
    const a = (u - 0.5) * 2.1;
    const bulge = top * 0.2 * Math.sin(Math.PI * Math.min(1, v * 1.25 + 0.06)) * (0.55 + 0.45 * Math.cos(a));
    const r = 2.05 + bulge;
    const chord = 1.05 * (1 - 0.55 * (2 * u - 1) ** 4);
    return vec(Math.sin(a) * r, Math.cos(a) * r, (0.5 - v) * chord);
  };
  for (let i = 0; i < cells; i++) {
    const color = rgb(bands[[1, 1, 2, 0, 3, 0, 0, 0, 0, 3, 0, 2, 1, 1][i]]);
    for (const top of [0, 1]) {
      for (let j = 0; j < 8; j++) {
        for (const half of [0, 1]) {
          // Two halves per cell, pinched at the seams, so each reads as inflated.
          const u0 = (i + half * 0.5) / cells;
          const u1 = (i + half * 0.5 + 0.5) / cells;
          const puff = (u: number) => (Math.abs((u * cells) % 1 - 0.5) < 0.01 ? 1.08 : 0.9);
          const a = at(u0, j / 8, top * puff(u0));
          const b = at(u1, j / 8, top * puff(u1));
          const c = at(u1, (j + 1) / 8, top * puff(u1));
          const d = at(u0, (j + 1) / 8, top * puff(u0));
          for (const p of [a, b, c, a, c, d]) {
            positions.push(p.x, p.y, p.z);
            colors.push(...color);
          }
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const canopy = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }));
  canopy.name = 'canopy';
  group.add(canopy);
  // One transform per line keeps the grip and the moving canopy connected in
  // both the local picture and engines which only receive rigid transforms.
  const up = vec(0, 1, 0);
  const cord = new THREE.BufferGeometry().setFromPoints([vec(), up]);
  const material = new THREE.LineBasicMaterial({ color: '#2a2c33' });
  const lines = [0, 2, 4, 6, 7, 9, 11, 13].map((i) => {
    const line = new THREE.Line(cord, material);
    line.name = 'wing-line';
    group.add(line);
    return { line, anchor: at((i + 0.5) / cells, 3 / 8, 0) };
  });
  const span = vec();
  function setWing(joints: Joints, opening: number, yaw: number, bank: number, pitch: number): void {
    canopy.position.copy(joints.neck);
    canopy.position.y += 0.36 * opening;
    canopy.rotation.set(pitch, -yaw, bank, 'YZX');
    canopy.scale.set(mix(0.2, 1, opening), mix(0.5, 1, opening), mix(0.4, 1, opening));
    canopy.updateMatrix();
    for (const { line, anchor } of lines) {
      const hand = anchor.x * Math.cos(yaw) > 0 ? 0 : 1;
      line.position.set(0, -LEN.grip, 0).applyQuaternion(joints.hands[hand]).add(joints.wrists[hand]);
      span.copy(anchor).applyMatrix4(canopy.matrix).sub(line.position);
      line.scale.y = span.length();
      line.quaternion.setFromUnitVectors(up, span.normalize());
    }
  }
  return { group, setWing };
}

const CELLS = 6;

/** The wingsuit's cloth: from each arm to the side of the body, and between the legs. */
export class SuitCloth {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;

  constructor() {
    const side = CELLS + 1;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3 * side * side * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const indices: number[] = [];
    for (let panel = 0; panel < 3; panel++)
      for (let r = 1; r <= CELLS; r++)
        for (let c = 1; c <= CELLS; c++) {
          const d = panel * side * side + r * side + c;
          indices.push(d - side - 1, d - side, d, d - side - 1, d, d - 1);
        }
    geometry.setIndex(indices);
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: OUTFIT.suit, roughness: 0.7, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.name = 'wingsuit';
  }

  /** Stretches the cloth over a pose; `time` lets it flutter. */
  stretch(joints: Joints, bones: Frame[], time: number): void {
    const { shoulders, elbows, wrists, hips, knees, ankles } = joints;
    const position = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const behind = vec(0, 0, -1).applyQuaternion(bones[BONE.spine].q);
    const p = vec();
    let at = 0;
    const panel = (place: (u: number, v: number) => THREE.Vector3, slack: number, k: number) => {
      for (let r = 0; r <= CELLS; r++)
        for (let c = 0; c <= CELLS; c++) {
          const u = c / CELLS;
          const v = r / CELLS;
          const full = Math.sin(Math.PI * u) * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, v * 0.8 + 0.1)));
          p.copy(place(u, v)).addScaledVector(behind, slack * full + 0.008 * v * Math.sin(time * 31 + u * 7 + v * 9 + k));
          position.setXYZ(at++, p.x, p.y, p.z);
        }
    };
    [1, -1].forEach((s, i) => {
      const out = vec(s * 0.05, 0.02, 0);
      const side = hips[i].clone().lerp(knees[i].joint, 0.45).add(out);
      const pit = shoulders[i].clone();
      const tip = wrists[i].clone().addScaledVector(elbows[i].joint.clone().sub(wrists[i]).normalize(), 0.04);
      panel((u, v) => {
        const lead = u < 0.5 ? pit.clone().lerp(elbows[i].joint, u * 2) : elbows[i].joint.clone().lerp(tip, u * 2 - 1);
        // The trailing edge is cut in, so it stays taut.
        const trail = side.clone().lerp(tip, u).lerp(pit, 0.16 * Math.sin(Math.PI * u));
        return lead.lerp(trail, v);
      }, 0.07, i);
    });
    panel((u, v) => {
      const legAt = (i: number) => (v < 0.5 ? hips[i].clone().lerp(knees[i].joint, v * 2) : knees[i].joint.clone().lerp(ankles[i], (v * 2 - 1) * 0.85));
      const across = legAt(0).lerp(legAt(1), u);
      return across.setY(across.y + mix(0, 0.07, v * v) * Math.sin(Math.PI * u));
    }, 0.06, 2);
    position.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
}
