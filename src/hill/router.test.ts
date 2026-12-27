import { describe, expect, it } from 'vitest';
import { hillPlaces } from './places';
import { loadPackage } from './package.fixture';
import { loadHart } from './hart.fixture';
import { SkiRouter, samplePolyline } from './router';

describe('Hart Highlands hill package', () => {
  const hill = loadHart();

  it('has the expected runs, lifts and terrain metadata', () => {
    expect(hill.runs).toHaveLength(12);
    expect(hill.lifts).toHaveLength(3);
    expect(hill.runs.map((r) => r.difficulty).sort()).toEqual([
      ...Array(6).fill('easy'),
      ...Array(5).fill('intermediate'),
      'advanced',
    ].sort());
    expect(hill.runs.some((r) => r.name === 'Terrain Park')).toBe(true);
    expect(hill.meta.stats.verticalDropM).toBeGreaterThan(45);
    expect(hill.meta.stats.verticalDropM).toBeLessThan(55);
    expect(hill.boundary?.local.length).toBeGreaterThan(20);
    expect(hill.terrain.localWidth).toBe(598);
    expect(hill.terrain.localHeight).toBe(554);
    expect(hill.buildings.length).toBeGreaterThan(50);
    expect(hill.roads.length).toBeGreaterThan(10);
    // Every run goes downhill from start to end.
    for (const run of hill.runs) expect(run.startElevation).toBeGreaterThan(run.endElevation);
    for (const lift of hill.lifts) expect(lift.endElevation).toBeGreaterThan(lift.startElevation);
  });

  it('names unnamed features by difficulty/lift type', () => {
    const named = hill.runs.find((r) => r.name === 'Terrain Park');
    expect(named?.displayName).toBe('Terrain Park');
    const unnamed = hill.runs.find((r) => !r.name);
    expect(unnamed?.displayName).toMatch(/run \d+$/);
    expect(hill.lifts.every((l) => /^Drag lift \d+$/.test(l.displayName))).toBe(true);
  });

  it.each(['hart-highlands', 'revelstoke', 'troll'])('uses real terminals in both directions at %s', (id) => {
    const skiArea = loadPackage(id);
    const [top, bottom] = hillPlaces(skiArea);
    const router = new SkiRouter(skiArea);
    const up = router.findRoute(bottom.point, top.point)!;
    expect(up.steps.some((s) => s.kind === 'lift')).toBe(true);
    const down = router.findRoute(top.point, bottom.point)!;
    expect(down.steps.some((s) => s.kind === 'run')).toBe(true);
    for (const step of [...up.steps, ...down.steps]) {
      expect(step.kind).not.toBe('access');
      if (step.kind !== 'lift') continue;
      const lift = skiArea.lifts.find((l) => l.id === step.featureId)!;
      expect(step.geometry[0]).toEqual(lift.local[0]);
      expect(step.geometry.at(-1)!.x).toBeCloseTo(lift.local.at(-1)!.x, 1);
      expect(step.geometry.at(-1)!.z).toBeCloseTo(lift.local.at(-1)!.z, 1);
    }
  });

  it('uses terrain extrema only where there are no lifts', () => {
    const endpoints = (name: string) => hillPlaces({ ...loadPackage(name), lifts: [] }).slice(0, 2).map((place) => place.point);
    expect(endpoints('hart-highlands')).toEqual([{ x: 62, z: 88 }, { x: 406, z: 332 }]);
    expect(endpoints('revelstoke')).toEqual([{ x: 5092, z: 3104 }, { x: 284, z: 4028 }]);
  });

  it.each([0, 17, 45, 80])('keeps the same traverses in order within %i metres', (connectM) => {
    const { nodes, edges } = new SkiRouter(hill, { connectM });
    const expected: number[][] = [];
    for (const a of nodes) {
      for (const b of nodes) {
        if (b.id <= a.id || !a.featureId || !b.featureId || a.featureId === b.featureId) continue;
        const distance = Math.hypot(a.x - b.x, a.z - b.z);
        if (a.inTransit || b.inTransit || (distance > 0.75 && !a.endpoint && !b.endpoint)) continue;
        if (distance <= connectM) {
          const gain = b.elevation - a.elevation;
          if (gain >= -15 && gain <= 5) expected.push([a.id, b.id]);
          if (gain <= 15 && gain >= -5) expected.push([b.id, a.id]);
        }
      }
    }
    expect(edges.filter((e) => e.kind === 'skate').map((e) => [e.from, e.to])).toEqual(expected);
  });

  it('builds a connected router graph', () => {
    const router = new SkiRouter(hill);
    expect(router.nodes.length).toBeGreaterThan(80);
    expect(router.edges.some((e) => e.kind === 'run')).toBe(true);
    expect(router.edges.some((e) => e.kind === 'lift')).toBe(true);
    expect(router.edges.some((e) => e.kind === 'skate')).toBe(true);
  });
});

describe('SkiRouter', () => {
  const hill = loadHart();
  const router = new SkiRouter(hill);

  it('samples a polyline at corners and regular intervals', () => {
    const pts = samplePolyline(
      [
        { x: 0, z: 0 },
        { x: 30, z: 0 },
        { x: 30, z: 30 },
      ],
      20,
    );
    expect(pts[0]).toMatchObject({ x: 0, z: 0 });
    expect(pts[pts.length - 1]).toMatchObject({ x: 30, z: 30 });
    expect(pts.some((p) => Math.abs(p.x - 30) < 1e-6 && Math.abs(p.z - 10) < 1e-6)).toBe(true);
    for (let i = 1; i < pts.length; i++) expect(pts[i].s).toBeGreaterThan(pts[i - 1].s);
  });

  it('routes from the summit to the base by skiing down a run', () => {
    const top = hill.runs.find((r) => r.name === 'Terrain Park')!;
    const start = top.local[0];
    const end = top.local[top.local.length - 1];
    const route = router.findRoute(start, end);
    expect(route).not.toBeNull();
    expect(route!.steps.some((s) => s.kind === 'run')).toBe(true);
    expect(route!.descentM).toBeGreaterThan(15);
    expect(route!.lengthM).toBeGreaterThan(100);
    expect(route!.geometry[0].x).toBeCloseTo(start.x, 4);
    expect(route!.geometry[route!.geometry.length - 1].z).toBeCloseTo(end.z, 4);
    expect(route!.profile[0].elevation).toBeCloseTo(hill.terrain.elevationAt(start.x, start.z), 4);
    expect(route!.profile[route!.profile.length - 1].elevation).toBeCloseTo(
      hill.terrain.elevationAt(end.x, end.z),
      4,
    );
    const lines = router.describeRoute(route!);
    expect(lines[0]).toMatch(/^Route:/);
    expect(lines.length).toBeGreaterThan(1);
  });

  it('routes from the base back up using a lift', () => {
    const lift = hill.lifts.reduce((a, b) => (a.riseM > b.riseM ? a : b));
    const start = lift.local[0];
    const end = lift.local[lift.local.length - 1];
    const route = router.findRoute(start, end);
    expect(route).not.toBeNull();
    expect(route!.steps.some((s) => s.kind === 'lift')).toBe(true);
    expect(route!.ascentM).toBeGreaterThan(30);
    // Lift wait time is included, so time is longer than a pure run of the same length.
    expect(route!.timeS).toBeGreaterThan(15);
  });

  it('connects a point near one trail to a point near another', () => {
    const start = hill.lifts[0].local[0];
    const end = hill.runs[0].local[hill.runs[0].local.length - 1];
    const route = router.findRoute(start, end);
    expect(route).not.toBeNull();
    expect(route!.steps.length).toBeGreaterThan(0);
    for (const step of route!.steps) {
      expect(step.lengthM).toBeGreaterThanOrEqual(0);
      expect(step.timeS).toBeGreaterThan(0);
      expect(step.instruction.length).toBeGreaterThan(0);
    }
  });
});
