import { BoxGeometry, Color, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { loadHart } from '../../hill/hart.fixture';
import { cutAllInstances, cutMesh } from './cells';
import { Forest, sliceCorners, sliceOf } from './forest';

describe('a mesh cut into cells', () => {
  it('keeps every face, with bounds of its own round each part', () => {
    const ground = new PlaneGeometry(1000, 1000, 40, 40).rotateX(-Math.PI / 2);
    const whole = new Mesh(ground, new MeshBasicMaterial());
    whole.name = 'land';
    whole.receiveShadow = true;
    const parts = cutMesh(whole, 250);
    expect(parts.length).toBeGreaterThan(8);
    const faces = (mesh: Mesh) => {
      const index = mesh.geometry.getIndex()!;
      return Array.from({ length: index.count / 3 }, (_, i) => [0, 1, 2].map((k) => index.getX(i * 3 + k)).join());
    };
    expect(parts.flatMap(faces).sort()).toEqual(faces(whole).sort());
    for (const part of parts) {
      expect(part).toMatchObject({ name: 'land', receiveShadow: true, castShadow: false });
      expect(part.geometry.getAttribute('position')).toBe(ground.getAttribute('position'));
      const { center, radius } = part.geometry.boundingSphere!;
      expect(radius).toBeLessThan(260);
      const at = new Vector3();
      const index = part.geometry.getIndex()!;
      for (let i = 0; i < index.count; i++) {
        at.fromBufferAttribute(ground.getAttribute('position'), index.getX(i));
        expect(at.distanceTo(center)).toBeLessThanOrEqual(radius + 1e-3);
      }
    }
  });

  it('keeps every instance and its colour', () => {
    const poles = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 60);
    for (let i = 0; i < 60; i++) {
      poles.setMatrixAt(i, new Matrix4().makeTranslation(i * 50, i, -i * 20));
      poles.setColorAt(i, new Color(i / 60, 0, 0));
    }
    poles.castShadow = true;
    const group = new Group().add(poles);
    cutAllInstances(group, 400);
    const found: string[] = [];
    for (const part of group.children as InstancedMesh[]) {
      expect(part.castShadow).toBe(true);
      expect(part.boundingSphere!.radius).toBeLessThan(400);
      const at = new Matrix4();
      const colour = new Color();
      for (let i = 0; i < part.count; i++) {
        part.getMatrixAt(i, at);
        part.getColorAt(i, colour);
        found.push([at.elements[12], at.elements[14], Math.round(colour.r * 60)].join());
      }
    }
    expect(group.children.length).toBeGreaterThan(4);
    expect(found.sort()).toEqual(Array.from({ length: 60 }, (_, i) => [i * 50, -i * 20, i].join()).sort());
  });
});

describe('the coarse trees by where they stand round the rider', () => {
  it('puts every tree inside the ground of its slice', () => {
    for (let i = 0; i < 2000; i++) {
      const angle = i * 2.399;
      const reach = 161 + ((i * 37) % 739);
      const [x, z] = [Math.cos(angle) * reach, Math.sin(angle) * reach];
      const [a, b, c, d] = sliceCorners(sliceOf(x, z), 0, 0, 900);
      const ring = [a, b, d, c];
      const sides = ring.map(([ax, az], k) => {
        const [bx, bz] = ring[(k + 1) % 4];
        return (bx - ax) * (z - az) - (bz - az) * (x - ax);
      });
      expect(sides.every((s) => s >= -1e-6) || sides.every((s) => s <= 1e-6)).toBe(true);
    }
  });

  it('hides no tree that is in view, whichever way the camera looks, and most of those that are not', () => {
    const { land } = loadHart();
    const trees = Array.from({ length: 6000 }, (_, i) => ({
      x: 500 + Math.cos(i * 2.399) * Math.sqrt(i) * 11,
      z: 500 + Math.sin(i * 2.399) * Math.sqrt(i) * 11,
      heightM: 6 + (i % 5),
      crownM: 3,
      species: (['spruce', 'pine', 'birch'] as const)[i % 3],
      young: false,
    }));
    const forest = new Forest(trees, land, { nearM: 70, farM: 900 }, 1500);
    forest.update(500, 500);
    const eye = new Vector3(500, land.elevationAt(500, 500) + 3, 500);
    const camera = new PerspectiveCamera(60, 0.46, 0.1, 16000);
    const at = new Matrix4();
    const foot = new Vector3();
    let shares = 0;
    for (let turn = 0; turn < 24; turn++) {
      const angle = (turn / 24) * Math.PI * 2;
      camera.position.copy(eye).add(new Vector3(-Math.cos(angle) * 9, 2, -Math.sin(angle) * 9));
      camera.lookAt(eye);
      camera.updateMatrixWorld();
      forest.cull(camera);
      let shown = 0;
      let all = 0;
      for (const mesh of forest.group.children as InstancedMesh[]) {
        if (mesh.castShadow) continue;
        all += mesh.count;
        if (mesh.visible) {
          shown += mesh.count;
          continue;
        }
        for (let i = 0; i < mesh.count; i++) {
          at.fromArray(mesh.instanceMatrix.array, (mesh.instanceMatrix as unknown as { offset: number }).offset + i * 16);
          foot.setFromMatrixPosition(at).project(camera);
          expect(foot.z < 1 && Math.abs(foot.x) < 1 && Math.abs(foot.y) < 1).toBe(false);
        }
      }
      expect(all).toBeGreaterThan(5000);
      shares += shown / all / 24;
    }
    expect(shares).toBeLessThan(0.45);
  });
});
