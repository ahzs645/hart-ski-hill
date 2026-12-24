/**
 * One mesh that covers the hill is drawn whole however little of it is in view, and again for its shadows. Cut into
 * square cells it is the same picture, and three.js leaves out the cells the camera, or the sun, does not see.
 */

import * as THREE from 'three';

const cellOf = (x: number, z: number, cellM: number) => `${Math.floor(x / cellM)},${Math.floor(z / cellM)}`;

function add<T>(cells: Map<string, T[]>, key: string, ...items: T[]): void {
  const cell = cells.get(key);
  if (cell) cell.push(...items);
  else cells.set(key, [...items]);
}

function like<T extends THREE.Mesh>(cut: T, mesh: THREE.Mesh): T {
  cut.name = mesh.name;
  cut.castShadow = mesh.castShadow;
  cut.receiveShadow = mesh.receiveShadow;
  return cut;
}

/** An indexed mesh as one for each cell its triangles lie in. They share its vertices; each has faces of its own. */
export function cutMesh(mesh: THREE.Mesh, cellM: number): THREE.Mesh[] {
  const { geometry } = mesh;
  const index = geometry.getIndex()!;
  const position = geometry.getAttribute('position');
  const cells = new Map<string, number[]>();
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const x = (position.getX(a) + position.getX(b) + position.getX(c)) / 3;
    const z = (position.getZ(a) + position.getZ(b) + position.getZ(c)) / 3;
    add(cells, cellOf(x, z, cellM), a, b, c);
  }
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  return [...cells.values()].map((faces) => {
    const part = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) part.setAttribute(name, attribute);
    part.setIndex(faces);
    // Its own faces' bounds: three.js would measure every vertex it shares.
    box.makeEmpty();
    for (const i of faces) box.expandByPoint(point.fromBufferAttribute(position, i));
    part.boundingBox = box.clone();
    part.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    return like(new THREE.Mesh(part, mesh.material), mesh);
  });
}

/** An instanced mesh as one for each cell its instances stand in. */
export function cutInstances(mesh: THREE.InstancedMesh, cellM: number): THREE.InstancedMesh[] {
  const cells = new Map<string, number[]>();
  const at = new THREE.Matrix4();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, at);
    add(cells, cellOf(at.elements[12], at.elements[14], cellM), i);
  }
  const colour = new THREE.Color();
  return [...cells.values()].map((items) => {
    const part = like(new THREE.InstancedMesh(mesh.geometry, mesh.material, items.length), mesh);
    items.forEach((from, to) => {
      mesh.getMatrixAt(from, at);
      part.setMatrixAt(to, at);
      if (!mesh.instanceColor) return;
      mesh.getColorAt(from, colour);
      part.setColorAt(to, colour);
    });
    part.computeBoundingSphere();
    return part;
  });
}

/** Cuts every instanced mesh under `root`, in place. */
export function cutAllInstances(root: THREE.Object3D, cellM: number): void {
  const found: THREE.InstancedMesh[] = [];
  root.traverse((part) => {
    if (part instanceof THREE.InstancedMesh && part.count > 0) found.push(part);
  });
  for (const mesh of found) {
    mesh.parent!.add(...cutInstances(mesh, cellM));
    mesh.removeFromParent();
    mesh.dispose();
  }
}
