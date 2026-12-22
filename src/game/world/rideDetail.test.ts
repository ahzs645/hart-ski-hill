import { InstancedMesh, Scene, WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { loadHart } from '../../hill/hart.fixture';
import { Forest } from './forest';
import { RideLight } from './light';

describe('changing detail during a ride', () => {
  it('reuses the same tree meshes and updates their detail even when standing still', () => {
    const trees = [15, 80, 300, 1100].map((x) => ({ x, z: 0, heightM: 9, crownM: 3, species: 'spruce' as const, young: false }));
    const forest = new Forest(trees, loadHart().land, { nearM: 70, farM: 900 }, 1500);
    const meshes = forest.group.children.filter((part) => part instanceof InstancedMesh);
    function counts() {
      forest.update(0, 0);
      const drawn = (near: boolean) => meshes.reduce((n, mesh) => n + (mesh.castShadow === near ? mesh.count : 0), 0);
      return [drawn(true), drawn(false)];
    }
    expect(counts()).toEqual([1, 2]);
    forest.setReach({ nearM: 120, farM: 1500 });
    expect(counts()).toEqual([2, 2]);
    forest.setReach({ nearM: 45, farM: 550 });
    expect(counts()).toEqual([1, 2]);
    expect(forest.group.children).toEqual(meshes);
  });

  it('resizes an existing shadow map in both directions and keeps the light on its texel grid', () => {
    const light = new RideLight(new Scene(), 2048);
    const shadow = light.sun.shadow;
    const target = new WebGLRenderTarget(2048, 2048);
    shadow.map = target;
    for (const size of [1024, 2048]) {
      light.setShadowSize(size);
      light.follow(123, 40, 125);
      expect(shadow.map).toBe(target);
      expect([target.width, target.height]).toEqual([size, size]);
      expect(shadow.mapSize.toArray()).toEqual([size, size]);
      const steps = light.sun.target.position.x / ((shadow.camera.right - shadow.camera.left) * 8 / size);
      expect(steps).toBeCloseTo(Math.round(steps));
    }
    target.dispose();
  });
});
