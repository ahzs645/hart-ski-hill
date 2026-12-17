import { describe, expect, it } from 'vitest';
import { loadHart } from '../hill/hart.fixture';
import type { PlainMesh } from './rideParts';
import { clearTrees, rideScenery, RiderFigure, routeMesh, SprayPuffs } from './rideParts';
import type { RiderPose } from './rideRenderer';
import { standingTrees } from './world/forest';
import { snowShapes } from './world/snowShapes';

const hill = loadHart();
const shapes = snowShapes(hill.runs);

const pose = (overrides: Partial<RiderPose> = {}): RiderPose => ({
  x: 200,
  y: hill.land.elevationAt(200, 200),
  z: 200,
  heading: 0.4,
  normal: { x: 0, y: 1, z: 0 },
  speed: 9,
  climb: 0,
  lean: 0.3,
  tuck: 0,
  windup: 0,
  slide: 0,
  plough: 0,
  backwards: false,
  spin: 0,
  push: 0,
  fallen: false,
  grounded: true,
  grabbing: false,
  wing: false,
  suit: false,
  lying: false,
  onLift: false,
  ...overrides,
});

/** Every vertex where it stands in the hill's frame. */
function placed(mesh: PlainMesh): number[][] {
  const out: number[][] = [];
  const matrices = mesh.instances ?? Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  for (let m = 0; m < matrices.length; m += 16) {
    const e = matrices.subarray(m, m + 16);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const [x, y, z] = [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]];
      out.push([e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]]);
    }
  }
  return out;
}

function wellFormed(mesh: PlainMesh): void {
  const vertices = mesh.positions.length / 3;
  expect(Number.isInteger(vertices)).toBe(true);
  expect(mesh.normals.length).toBe(mesh.positions.length);
  expect(mesh.colors.length).toBe(mesh.positions.length);
  expect(mesh.indices.length % 3).toBe(0);
  expect(Math.max(...mesh.indices)).toBeLessThan(vertices);
  expect(mesh.positions.every(Number.isFinite)).toBe(true);
  expect(mesh.colors.every((c) => c >= 0 && c <= 1)).toBe(true);
  for (let i = 0; i < mesh.normals.length; i += 3) {
    expect(Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2])).toBeCloseTo(1, 3);
  }
  if (mesh.instances) expect(mesh.instances.length % 16).toBe(0);
}

describe('the ride scenery as plain meshes', () => {
  const scenery = rideScenery(hill, { shapes });

  it('holds the houses, the lifts, what stands along the runs and the shaped snow, each well formed', () => {
    const groups = new Set(scenery.map((mesh) => mesh.id.split('/')[0]));
    expect([...groups].sort()).toEqual(['houses', 'lifts', 'runs', 'shaped-snow']);
    expect(new Set(scenery.map((mesh) => mesh.id)).size).toBe(scenery.length);
    scenery.forEach(wellFormed);
    // Masts, arms, rods and bars stand on each lift as instances; poles and bands along every run.
    const instanced = scenery.filter((mesh) => mesh.instances);
    expect(instanced.filter((mesh) => mesh.id.startsWith('lifts/')).map((mesh) => mesh.id.split('-')[1])).toEqual(['masts', 'arms', 'rods', 'bars']);
    // A band of each difficulty's colour is its own mesh.
    expect(scenery.filter((mesh) => mesh.id.startsWith('runs/marker-bands')).length).toBeGreaterThan(1);
    expect(scenery.filter((mesh) => mesh.id.startsWith('shaped-snow')).length).toBe(shapes.length);
  });

  it('stays on the land, and inside a few hundred thousand vertices', () => {
    let vertices = 0;
    const around = hill.land.around!;
    for (const mesh of scenery) {
      const points = placed(mesh);
      vertices += points.length;
      for (const [x, y, z] of points) {
        expect(x).toBeGreaterThan(around.x);
        expect(x).toBeLessThan(around.x + around.spanM);
        expect(z).toBeGreaterThan(around.z);
        expect(z).toBeLessThan(around.z + around.spanM);
        const ground = hill.land.elevationAt(x, z);
        expect(y).toBeGreaterThan(ground - 12);
        expect(y).toBeLessThan(ground + 40);
      }
    }
    expect(vertices).toBeLessThan(400_000);
  });

  it('puts the lift cables at their height over the lift line', () => {
    const cables = scenery.filter((mesh) => mesh.id.startsWith('lifts/line'));
    expect(cables.length).toBe(hill.lifts.length * 2);
    const [x, y, z] = placed(cables[0])[0];
    expect(y - hill.land.elevationAt(x, z)).toBeCloseTo(6.1, 0);
  });

  it('draws a route as an unlit line in the route colour, and nothing for none', () => {
    expect(routeMesh(null)).toBeNull();
    expect(routeMesh([{ x: 0, y: 0, z: 0 }])).toBeNull();
    const route = routeMesh([
      { x: 10, y: 700, z: 10 },
      { x: 20, y: 698, z: 30 },
      { x: 25, y: 697, z: 50 },
    ])!;
    wellFormed(route);
    expect(route.unlit).toBe(true);
    for (const [x, , z] of placed(route)) {
      expect(x).toBeGreaterThan(9.8);
      expect(z).toBeLessThan(50.2);
    }
  });
});

describe('the rider as a headless figure', () => {
  const figure = new RiderFigure();
  const zeros = (transforms: Float32Array) =>
    figure.parts.map((_, i) => transforms.subarray(i * 16, i * 16 + 16).every((v) => v === 0));

  it('has about forty well formed parts, numbered the same in every pose', () => {
    expect(figure.parts.length).toBeGreaterThan(30);
    expect(figure.parts.length).toBeLessThan(50);
    figure.parts.forEach(wellFormed);
    // The cloth comes last, declared to change shape.
    const cloth = figure.parts[figure.parts.length - 1];
    expect(cloth.id).toBe('rider/wingsuit');
    expect(cloth.reshaped).toBe(true);
    expect(figure.parts.filter((part) => part.reshaped)).toHaveLength(1);
    const ids = figure.parts.map((part) => part.id);
    figure.pose(pose(), 0);
    const first = figure.transforms();
    figure.pose(pose({ x: 230, z: 260, y: hill.land.elevationAt(230, 260), lean: -0.8, tuck: 1 }), 0.05);
    const second = figure.transforms();
    expect(figure.parts.map((part) => part.id)).toEqual(ids);
    expect(first.length).toBe(figure.parts.length * 16);
    expect(second.length).toBe(first.length);
    expect(zeros(first)).toEqual(zeros(second));
  });

  it('stands each shown part at the rider', () => {
    const at = pose({ x: 150, z: 120, y: hill.land.elevationAt(150, 120) });
    figure.pose(at, 0);
    const transforms = figure.transforms();
    const hidden = zeros(transforms);
    figure.parts.forEach((_, i) => {
      if (hidden[i]) return;
      const e = transforms.subarray(i * 16, i * 16 + 16);
      expect(Math.hypot(e[12] - at.x, e[13] - at.y, e[14] - at.z)).toBeLessThan(2.5);
      expect(e[15]).toBe(1);
    });
  });

  it('gives all-zero matrices to what is not shown: the other gear, the wing on the ground, and a hidden rider', () => {
    figure.setGear('board');
    figure.pose(pose(), 0);
    const onBoard = zeros(figure.transforms());
    figure.setGear('skis');
    figure.pose(pose(), 0);
    const onSkis = zeros(figure.transforms());
    expect(onBoard.filter(Boolean).length).toBeGreaterThan(0);
    expect(onSkis.filter(Boolean).length).toBeGreaterThan(0);
    expect(onBoard).not.toEqual(onSkis);
    // Hidden on the snow in both: the wing, its cords and the suit's cloth.
    const wing = onBoard.map((hidden, i) => hidden && onSkis[i]);
    expect(wing.filter(Boolean).length).toBe(3);
    // In the air under the wing, it is shown.
    for (let k = 0; k < 20; k++) figure.pose(pose({ wing: true, grounded: false }), 0.1);
    const flying = zeros(figure.transforms());
    // Under the wing: the wing and cords shown, the suit still not worn.
    expect(wing.filter((was, i) => was && !flying[i])).toHaveLength(2);

    figure.show(false);
    expect(figure.transforms().every((v) => v === 0)).toBe(true);
    figure.show(true);
    expect(figure.transforms().some((v) => v !== 0)).toBe(true);
  });
});

describe('the wingsuit’s cloth', () => {
  it('is shown with its shape while the suit is worn in the air, and has none otherwise', () => {
    const figure = new RiderFigure();
    const cloth = figure.parts.length - 1;
    figure.pose(pose(), 0);
    expect(figure.shapes()).toEqual([]);
    for (let k = 0; k < 20; k++) figure.pose(pose({ suit: true, grounded: false, y: pose().y + 8 }), 0.1);
    const [shape] = figure.shapes();
    expect(shape.id).toBe('rider/wingsuit');
    expect(shape.positions.length).toBe(figure.parts[cloth].positions.length);
    expect(shape.normals.length).toBe(shape.positions.length);
    // The cloth spans the rider: shoulders to hands to feet, well over a metre.
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 1; i < shape.positions.length; i += 3) {
      lo = Math.min(lo, shape.positions[i]);
      hi = Math.max(hi, shape.positions[i]);
    }
    expect(hi - lo).toBeGreaterThan(0.8);
    // The back is the front turned round.
    const half = shape.normals.length / 2;
    expect(shape.normals[half + 1]).toBeCloseTo(-shape.normals[1], 6);
    const transforms = figure.transforms();
    expect(transforms.subarray(cloth * 16, cloth * 16 + 16).some((v) => v !== 0)).toBe(true);
  });
});

describe('spray as numbers', () => {
  it('gives each puff in the air as x, y, z, size and opacity, and none once they have settled', () => {
    const spray = new SprayPuffs();
    expect(spray.live().length).toBe(0);
    spray.emit(10, 700, 20, 1, 2, 0, 0.3);
    spray.emit(11, 700, 20, -1, 2, 0, 0.3);
    spray.step(0.05);
    const live = spray.live();
    expect(live.length).toBe(10);
    expect(live[0]).toBeGreaterThan(10);
    expect(live[1]).toBeGreaterThan(700);
    expect(live[3]).toBeGreaterThan(0);
    expect(live[4]).toBeGreaterThan(0);
    expect(live[4]).toBeLessThanOrEqual(0.5);
    spray.step(1.2);
    expect(spray.live().length).toBe(0);
    spray.emit(10, 700, 20, 1, 2, 0, 0.3);
    spray.step(0.05);
    spray.clear();
    expect(spray.live().length).toBe(0);
  });
});

describe('the trees as found', () => {
  it('are the trees the ride stands, at their surveyed height', () => {
    const found = clearTrees(hill);
    const drawn = standingTrees(hill);
    expect(found.length).toBe(drawn.length);
    expect(found.length).toBeLessThan(hill.trees.length);
    const tall = found.findIndex((tree) => tree.heightM > 12);
    expect(found[tall].heightM).toBeGreaterThan(drawn[tall].heightM);
    expect(found[tall].x).toBe(drawn[tall].x);
  });

});
