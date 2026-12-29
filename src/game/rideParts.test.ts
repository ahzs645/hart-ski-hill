import { describe, expect, it } from 'vitest';
import { loadHart } from '../hill/hart.fixture';
import type { PlainMesh } from './rideParts';
import { clearTrees, LiftCarriers, NightParts, rideScenery, RiderFigure, routeMesh, SprayPuffs } from './rideParts';
import { planLifts } from './world/lifts/plan';
import { RIDE_DRESS, type RiderPose } from './rideRenderer';
import { planNightLamps } from './world/nightPlan';
import { LiftLine } from './world/lifts/liftLine';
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

describe('what is lit by night, as an engine is given it', () => {
  const lifts = planLifts(hill);
  const world = { lifts, trees: standingTrees(hill) };
  const on = (frames: Float32Array) => Array.from({ length: frames.length / 16 }, (_, i) => frames[i * 16 + 15]);

  it('puts out the lamps by day and leaves the posts standing', () => {
    const night = new NightParts(hill, { lifts, lamps: planNightLamps(hill, world, 'groomed') });
    night.parts.forEach(wellFormed);
    const [posts, glow, ...far] = night.parts;
    expect([[posts.id, posts.unlit ?? false], [glow.id, glow.unlit]]).toEqual([['night/posts', false], ['night/glow', true]]);
    expect(far.every((part) => part.unlit)).toBe(true);
    expect(on(night.transforms(true)).slice(0, 2)).toEqual([1, 1]);
    expect(on(night.transforms(false))).toEqual([1, 0, ...far.map(() => 0)]);
  });

  it('keeps lamps far down the hill in sight, larger the farther, and only by night', () => {
    const lamps = planNightLamps(hill, world, 'groomed').filter(({ kind }) => kind === 'post');
    const night = new NightParts(hill, { lifts, lamps });
    const { x, y, z } = lamps[0].at;
    const eye = { x, y: y + 200, z };
    const frames = night.transforms(true, undefined, eye);
    const sizes = on(frames).flatMap((shown, i) => {
      if (i < 2 || !shown) return [];
      const m = frames.subarray(i * 16, i * 16 + 16);
      return [{ wide: Math.hypot(m[0], m[1], m[2]), off: Math.hypot(m[12] - eye.x, m[13] - eye.y, m[14] - eye.z) }];
    });
    expect(sizes.length).toBeGreaterThan(20);
    for (const { wide, off } of sizes) expect(wide / off).toBeCloseTo(sizes[0].wide / sizes[0].off, 4);
    expect(on(night.transforms(false, undefined, eye)).slice(2).some(Boolean)).toBe(false);
  });

  it('lights the nearest cabins where they hang, and only by night', () => {
    const gondola = new LiftLine({ id: 'g', name: 'G', aerialway: 'gondola', line: [{ x: 0, z: 0 }, { x: 0, z: -900 }] }, { groundAt: () => 0 });
    const carriers = new LiftCarriers([gondola], RIDE_DRESS);
    const { x, y, z } = gondola.carrier(2, 9);
    const view = { eye: { x: x + 4, y, z }, target: { x, y, z }, rider: { x, y, z }, riderInView: true, clock: 9 };
    const lit = carriers.parts.flatMap((part, i) => (part.unlit ? [i] : []));
    expect(lit.length).toBeGreaterThan(4);
    const [dark, bright] = [carriers.transforms(view), carriers.transforms(view, undefined, true)];
    expect(lit.every((i) => dark[i * 16 + 15] === 0)).toBe(true);
    expect([...bright.subarray(lit[0] * 16, lit[0] * 16 + 16)]).toEqual([...bright.subarray(0, 16)]);
  });
});

describe('the ride scenery as plain meshes', () => {
  const lifts = planLifts(hill);
  const scenery = rideScenery(hill, { shapes, lifts, trees: standingTrees(hill) });

  it('holds the houses, the lifts, what stands along the runs and the shaped snow, each well formed', () => {
    const groups = new Set(scenery.map((mesh) => mesh.id.split('/')[0]));
    expect([...groups].sort()).toEqual(['furniture', 'houses', 'lifts', 'runs', 'shaped-snow']);
    expect(new Set(scenery.map((mesh) => mesh.id)).size).toBe(scenery.length);
    scenery.forEach(wellFormed);
    // Each lift's towers, then the stations and the ropes of them all.
    expect(scenery.filter((mesh) => mesh.id.startsWith('lifts/')).map((mesh) => mesh.id.replace(/^lifts\/|-\d+$/g, ''))).toEqual([...hill.lifts.map(() => 'lift-line'), 'lift-stations', 'lift-ropes']);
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

  it('hangs the ropes clear of the snow', () => {
    const [ropes] = scenery.filter((mesh) => mesh.id.startsWith('lifts/lift-ropes'));
    for (const [x, y, z] of placed(ropes)) expect(y - hill.land.elevationAt(x, z)).toBeGreaterThan(2.6);
  });

  it('puts the nearest bars of the lifts where the clock has them, and the rest nowhere', () => {
    const carriers = new LiftCarriers(lifts, RIDE_DRESS, 10);
    carriers.parts.forEach(wellFormed);
    const [line] = lifts;
    const { x, y, z } = line.carrier(3, 50);
    const view = { eye: { x, y, z: z + 1 }, target: { x, y, z }, rider: { x, y: y - 6, z }, riderInView: true, clock: 50 };
    const frames = carriers.transforms(view);
    expect(frames.length).toBe(carriers.parts.length * 16);
    [x, y, z].forEach((v, i) => expect(frames[12 + i]).toBeCloseTo(v, 2));
    const shown = (f: Float32Array) => carriers.parts.filter((_, i) => f[i * 16 + 15] === 1).map((part) => part.id);
    expect(shown(frames)).toHaveLength(10);
    // The one a rider is on comes apart: its drum, its cord and its T.
    const ridden = shown(carriers.transforms({ ...view, seat: { kind: 'tow', lift: 0, carrier: 3, bar: 0 } }));
    expect(ridden.filter((id) => id.includes('ridden'))).toHaveLength(3);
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

  it('has some fifty well formed parts, numbered the same in every pose', () => {
    expect(figure.parts.length).toBeGreaterThan(40);
    expect(figure.parts.length).toBeLessThan(60);
    figure.parts.forEach(wellFormed);
    // The cloths come last, declared to change shape.
    expect(figure.parts.slice(-2).map((part) => part.id)).toEqual(['rider/clothes', 'rider/wingsuit']);
    expect(figure.parts.map((part) => !!part.reshaped).lastIndexOf(false)).toBe(figure.parts.length - 3);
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
    expect(hidden[figure.parts.length - 2]).toBe(false);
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
    // Hidden on the snow in both: the wing, its cords and the suit's cloth, and the stiff pieces nobody asked for.
    const wing = onBoard.map((hidden, i) => hidden && onSkis[i] && !figure.parts[i].id.startsWith('rider/piece'));
    const hidden = figure.parts.filter((_, i) => wing[i]).map((part) => part.id);
    expect(hidden.filter((id) => id.endsWith('-wing-line'))).toHaveLength(8);
    expect(hidden.filter((id) => id.endsWith('-canopy'))).toHaveLength(1);
    expect(hidden).toContain('rider/wingsuit');
    // In the air under the wing, it is shown.
    for (let k = 0; k < 20; k++) figure.pose(pose({ wing: true, grounded: false }), 0.1);
    const flying = zeros(figure.transforms());
    // Under the wing: the wing and cords shown, the suit still not worn.
    expect(figure.parts.filter((_, i) => wing[i] && flying[i]).map((part) => part.id)).toEqual(['rider/wingsuit']);

    figure.show(false);
    expect(figure.transforms().every((v) => v === 0)).toBe(true);
    figure.show(true);
    expect(figure.transforms().some((v) => v !== 0)).toBe(true);
  });
});

describe('the clothes', () => {
  const figure = new RiderFigure();
  const body = figure.parts.length - 2;
  const at = (mesh: PlainMesh, e: Float32Array) => placed({ ...mesh, instances: e });

  it('bend with every pose, in about seven thousand vertices', () => {
    figure.pose(pose(), 0);
    const [first] = figure.shapes();
    expect(first.id).toBe('rider/clothes');
    expect(first.positions.length).toBe(figure.parts[body].positions.length);
    expect(first.positions.length / 3).toBeLessThan(8000);
    figure.pose(pose({ tuck: 1 }), 0);
    const [tucked] = figure.shapes();
    expect(tucked.positions).not.toEqual(first.positions);
    expect(tucked.positions.every(Number.isFinite)).toBe(true);
    expect(tucked.normals.every(Number.isFinite)).toBe(true);
  });

  it('come in stiff pieces, in the same place, for an engine that cannot reshape them', () => {
    figure.pose(pose({ lean: 0.8, tuck: 0.6 }), 0);
    const bent = figure.transforms();
    const stiff = figure.transforms(undefined, false);
    const isPiece = figure.parts.map((part) => part.id.startsWith('rider/piece'));
    expect(isPiece.filter(Boolean).length).toBeGreaterThan(14);
    figure.parts.forEach((part, i) => {
      const zero = (e: Float32Array) => e.subarray(i * 16, i * 16 + 16).every((v) => v === 0);
      if (isPiece[i]) expect([zero(bent), zero(stiff)]).toEqual([true, false]);
      else if (part.reshaped) expect(zero(stiff)).toBe(true);
      else expect(zero(stiff)).toBe(zero(bent));
    });
    // Every piece lies within a few centimetres of the bent clothes.
    const [shape] = figure.shapes();
    const cloth = at({ ...figure.parts[body], positions: shape.positions }, bent.subarray(body * 16, body * 16 + 16));
    const near = (p: number[]) => Math.min(...cloth.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])));
    figure.parts.forEach((part, i) => {
      if (!isPiece[i]) return;
      const points = at(part, stiff.subarray(i * 16, i * 16 + 16));
      for (let k = 0; k < points.length; k += 97) expect(near(points[k])).toBeLessThan(0.09);
    });
  });
});

describe('the wingsuit’s cloth', () => {
  it('is shown with its shape while the suit is worn in the air, and has none otherwise', () => {
    const figure = new RiderFigure();
    const cloth = figure.parts.length - 1;
    figure.pose(pose(), 0);
    expect(figure.shapes().map((shape) => shape.id)).toEqual(['rider/clothes']);
    for (let k = 0; k < 20; k++) figure.pose(pose({ suit: true, grounded: false, y: pose().y + 8 }), 0.1);
    const shape = figure.shapes()[1];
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
    spray.step(2.5);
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
