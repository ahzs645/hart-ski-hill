/**
 * Ski router: a directed graph of runs (downhill), lifts (uphill) and short traverse
 * connectors between nearby trails. Edges are weighted by a simple time estimate so
 * the least-cost route is the fastest way to ski/get to a point on the hill.
 */

import type { Hill } from './loadHill';
import { difficultyStyle, formatDistance, formatMeters, formatTime } from './format';
import type { Vec2 } from './types';

export type EdgeKind = 'run' | 'lift' | 'hike' | 'skate' | 'access';

export interface RouteStep {
  kind: EdgeKind;
  featureId?: string;
  name: string;
  detail: string;
  instruction: string;
  difficulty?: string;
  lengthM: number;
  elevationDeltaM: number;
  timeS: number;
  geometry: Vec2[];
}

export interface RouteProfilePoint {
  distanceM: number;
  elevation: number;
}

export interface SkiRoute {
  requestedStart: Vec2;
  requestedEnd: Vec2;
  geometry: Vec2[];
  steps: RouteStep[];
  lengthM: number;
  timeS: number;
  /** Total descending elevation along the route. */
  descentM: number;
  /** Total ascending elevation along the route. */
  ascentM: number;
  startElevation: number;
  endElevation: number;
  profile: RouteProfilePoint[];
}

export interface RouterOptions {
  /** Spacing of graph nodes along a trail/lift, metres. */
  sampleM?: number;
  /** Maximum distance for a traverse connector between different features, metres. */
  connectM?: number;
  skateSpeedMps?: number;
  accessSpeedMps?: number;
  liftSpeedMps?: number;
  liftWaitS?: number;
  /** Maximum number of nearby graph nodes considered for entering/leaving the graph. */
  accessCandidates?: number;
}

interface GraphNode {
  id: number;
  x: number;
  z: number;
  elevation: number;
  featureId?: string;
  inTransit?: boolean;
  endpoint?: boolean;
  featureKind?: 'run' | 'lift' | 'hike';
}

interface GraphEdge {
  id: number;
  from: number;
  to: number;
  kind: EdgeKind;
  featureId?: string;
  featureName?: string;
  difficulty?: string;
  aerialway?: string;
  lengthM: number;
  timeS: number;
  elevationDeltaM: number;
}

interface SampledPoint {
  x: number;
  z: number;
  s: number;
}

function polylineCumulative(points: Vec2[]): number[] {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  }
  return cum;
}

function pointAlong(points: Vec2[], cum: number[], s: number): Vec2 {
  const total = cum[cum.length - 1];
  const clamped = Math.max(0, Math.min(total, s));
  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= clamped) lo = mid;
    else hi = mid;
  }
  const segLen = cum[hi] - cum[lo];
  if (segLen <= 1e-9) return { x: points[hi].x, z: points[hi].z };
  const t = (clamped - cum[lo]) / segLen;
  return {
    x: points[lo].x + (points[hi].x - points[lo].x) * t,
    z: points[lo].z + (points[hi].z - points[lo].z) * t,
  };
}

/** Samples a polyline at original corners plus regular `step` intervals. */
export function samplePolyline(points: Vec2[], step: number): SampledPoint[] {
  if (points.length === 0) return [];
  const cum = polylineCumulative(points);
  const total = cum[cum.length - 1];
  const distances: number[] = [];
  for (const s of cum) distances.push(s);
  for (let s = 0; s <= total + 1e-6; s += step) distances.push(Math.min(total, s));
  if (distances[distances.length - 1] < total - 1e-6) distances.push(total);
  distances.sort((a, b) => a - b);
  const deduped: number[] = [];
  let last = -Infinity;
  for (const d of distances) {
    if (deduped.length === 0 || d - last > Math.min(0.5, step * 0.25)) {
      deduped.push(d);
      last = d;
    }
  }
  // A regular sample just before the terminus must not displace the
  // station or junction itself when the two fall in the same bucket.
  if (total > 0 && deduped.length === 1) deduped.push(total);
  else deduped[deduped.length - 1] = total;
  return deduped.map((s) => {
    const p = pointAlong(points, cum, s);
    return { x: p.x, z: p.z, s };
  });
}

class MinHeap {
  private costs: number[] = [];
  private values: number[] = [];

  get size(): number {
    return this.values.length;
  }

  push(cost: number, value: number): void {
    this.costs.push(cost);
    this.values.push(value);
    let i = this.values.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.costs[parent] <= this.costs[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): { cost: number; value: number } | null {
    if (this.values.length === 0) return null;
    const cost = this.costs[0];
    const value = this.values[0];
    const lastCost = this.costs.pop()!;
    const lastValue = this.values.pop()!;
    if (this.values.length > 0) {
      this.costs[0] = lastCost;
      this.values[0] = lastValue;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.costs.length && this.costs[left] < this.costs[smallest]) smallest = left;
        if (right < this.costs.length && this.costs[right] < this.costs[smallest]) smallest = right;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return { cost, value };
  }

  private swap(a: number, b: number): void {
    [this.costs[a], this.costs[b]] = [this.costs[b], this.costs[a]];
    [this.values[a], this.values[b]] = [this.values[b], this.values[a]];
  }
}

export class SkiRouter {
  readonly nodes: GraphNode[] = [];
  readonly edges: GraphEdge[] = [];
  private adjacency: { edge: GraphEdge; to: number }[][] = [];
  private readonly sampleM: number;
  private readonly connectM: number;
  private readonly stationM: number;
  private readonly skateSpeed: number;
  private readonly accessSpeed: number;
  private readonly liftSpeed: number;
  private readonly liftWaitS: number;
  private readonly accessCandidates: number;

  constructor(readonly hill: Hill, options: RouterOptions = {}) {
    this.sampleM = options.sampleM ?? 20;
    this.connectM = options.connectM ?? 45;
    this.stationM = options.connectM ?? 60;
    this.skateSpeed = options.skateSpeedMps ?? 3;
    this.accessSpeed = options.accessSpeedMps ?? 2.5;
    this.liftSpeed = options.liftSpeedMps ?? 3.2;
    this.liftWaitS = options.liftWaitS ?? 15;
    this.accessCandidates = options.accessCandidates ?? 6;
    this.buildGraph();
  }

  private addNode(x: number, z: number, featureId?: string, featureKind?: 'run' | 'lift' | 'hike'): number {
    const id = this.nodes.length;
    this.nodes.push({ id, x, z, elevation: this.hill.terrain.elevationAt(x, z), featureId, featureKind });
    this.adjacency.push([]);
    return id;
  }

  private addEdge(
    from: number,
    to: number,
    kind: EdgeKind,
    lengthM: number,
    timeS: number,
    extra: Partial<GraphEdge> = {},
  ): GraphEdge {
    const edge: GraphEdge = {
      id: this.edges.length,
      from,
      to,
      kind,
      lengthM,
      timeS: Math.max(0.05, timeS),
      elevationDeltaM: this.nodes[to].elevation - this.nodes[from].elevation,
      ...extra,
    };
    this.edges.push(edge);
    this.adjacency[from].push({ edge, to });
    return edge;
  }

  private buildGraph(): void {
    // Runs: down the fall line (feature coordinates are ordered top -> bottom).
    for (const run of this.hill.runs) {
      const samples = samplePolyline(run.local, this.sampleM);
      const nodes = samples.map((p) => this.addNode(p.x, p.z, run.id, 'run'));
      for (const id of [nodes[0], nodes.at(-1)!]) this.nodes[id].endpoint = true;
      const speed = difficultyStyle(run.difficulty).speedMps;
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = this.nodes[nodes[i]];
        const b = this.nodes[nodes[i + 1]];
        const lengthM = Math.hypot(b.x - a.x, b.z - a.z);
        this.addEdge(nodes[i], nodes[i + 1], 'run', lengthM, lengthM / speed, {
          featureId: run.id,
          featureName: run.displayName,
          difficulty: run.difficulty,
        });
      }
    }

    // Only mapped piste hikes can supply uphill access on foot.
    // Follow the recorded line, including any one-way restriction.
    for (const hike of this.hill.hikes ?? []) {
      const samples = samplePolyline(hike.local, this.sampleM);
      const nodes = samples.map((p) => this.addNode(p.x, p.z, hike.id, 'hike'));
      for (const id of [nodes[0], nodes.at(-1)!]) this.nodes[id].endpoint = true;
      const walk = (from: number, to: number) => {
        const a = this.nodes[from], b = this.nodes[to];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        // Rough planning allowance of 3 km/h plus 10 seconds per metre climbed.
        this.addEdge(from, to, 'hike', length, length * 1.2 + Math.max(0, b.elevation - a.elevation) * 10, {
          featureId: hike.id, featureName: hike.name,
        });
      };
      for (let i = 1; i < nodes.length; i++) {
        walk(nodes[i - 1], nodes[i]);
        if (!hike.oneWay) walk(nodes[i], nodes[i - 1]);
      }
    }

    // Lifts: up the line (feature coordinates are ordered bottom -> top).
    for (const lift of this.hill.lifts) {
      const samples = samplePolyline(lift.local, this.sampleM);
      const nodes = samples.map((p) => this.addNode(p.x, p.z, lift.id, 'lift'));
      for (const id of [nodes[0], nodes.at(-1)!]) this.nodes[id].endpoint = true;
      // No getting on or off a lift where it crosses a piste.
      for (const id of nodes.slice(1, -1)) this.nodes[id].inTransit = true;
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = this.nodes[nodes[i]];
        const b = this.nodes[nodes[i + 1]];
        const lengthM = Math.hypot(b.x - a.x, b.z - a.z);
        this.addEdge(nodes[i], nodes[i + 1], 'lift', lengthM, lengthM / this.liftSpeed + (i === 0 ? this.liftWaitS : 0), {
          featureId: lift.id,
          featureName: lift.displayName,
          aerialway: lift.aerialway,
        });
      }
    }

    // A traverse fits in one cell or crosses into one of its eight neighbours.
    // Retain node order for equal-cost paths and reproducible edge ids.
    // A lift terminus may be across a base plaza from the snow.
    const side = Math.max(1, this.stationM);
    const cells = new Map<string, GraphNode[]>();
    for (const node of this.nodes) {
      if (!node.featureId || node.inTransit) continue;
      const key = Math.floor(node.x / side) + ',' + Math.floor(node.z / side);
      const bucket = cells.get(key);
      if (bucket) bucket.push(node);
      else cells.set(key, [node]);
    }
    for (const a of this.nodes) {
      if (!a.featureId || a.inTransit) continue;
      const i = a.id;
      const x = Math.floor(a.x / side);
      const z = Math.floor(a.z / side);
      const candidates: GraphNode[] = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = cells.get((x + dx) + ',' + (z + dz));
          if (!bucket) continue;
          for (const b of bucket) {
            if (b.id > i && b.featureId !== a.featureId) candidates.push(b);
          }
        }
      }
      candidates.sort((a, b) => a.id - b.id);
      for (const b of candidates) {
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        const station = a.featureKind === 'lift' || b.featureKind === 'lift';
        if (d > (station ? this.stationM : this.connectM)) continue;
        // A drawn crossing alone does not give access. Keep small, labelled
        // transfers at trail ends or stations. Do not climb a hillside by
        // hopping between close, parallel runs.
        if (d > 0.75 && !a.endpoint && !b.endpoint) continue;
        const transfer = (from: GraphNode, to: GraphNode) => {
          const climb = to.elevation - from.elevation;
          if (climb > 5 || climb < -15) return;
          // Prefer mapped lines over cutting corners on a footpath. Keep
          // the transfer penalty out of the travel time shown to the rider.
          const timeS = d < 0.75 ? 0.4 : d / this.skateSpeed + 10 * Math.max(0, climb);
          this.addEdge(from.id, to.id, 'skate', d, timeS, { featureName: 'Traverse · Not on a mapped trail' });
        };
        transfer(a, b);
        transfer(b, a);
      }
    }
  }

  /** Nodes closest to a point (Euclidean), with their straight-line distance. */
  private nearbyNodes(point: Vec2, count: number): { node: GraphNode; distanceM: number }[] {
    const result = this.nodes
      .filter((node) => !node.inTransit)
      .map((node) => ({ node, distanceM: Math.hypot(node.x - point.x, node.z - point.z) }))
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, Math.max(1, count));
    // A requested mapped endpoint must use the graph there. Otherwise the
    // six nearest samples can skip part of a lift or cross an unmapped gap.
    if (result[0]?.distanceM < 0.75) return result.filter((c) => c.distanceM < 0.75);
    return result.filter((c) => c.distanceM <= this.connectM);
  }

  /** First point on the requested downhill line accessible from start.
   * Offer this separately when the top is cut off. Never bridge the gap. */
  reachableEntry(start: Vec2, runId: string): Vec2 | null {
    const queue = this.nearbyNodes(start, this.accessCandidates).map(({ node }) => node.id);
    const seen = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      for (const { to } of this.adjacency[queue[i]]) {
        if (seen.has(to)) continue;
        seen.add(to);
        queue.push(to);
      }
    }
    // Run nodes are sampled in downhill order. A bottom alone gives no descent.
    const line = this.nodes.filter((node) => node.featureKind === 'run' && node.featureId === runId);
    const entry = line.slice(1, -1).find((node) => seen.has(node.id));
    return entry ? { x: entry.x, z: entry.z } : null;
  }

  findRoute(start: Vec2, end: Vec2): SkiRoute | null {
    if (this.nodes.length === 0) return null;
    const dist = new Float64Array(this.nodes.length).fill(Infinity);
    const prevNode = new Int32Array(this.nodes.length).fill(-1);
    const prevEdge = new Int32Array(this.nodes.length).fill(-1);
    const heap = new MinHeap();

    // Multi-source: skate from the requested start to the nearest few graph nodes.
    const startCandidates = this.nearbyNodes(start, this.accessCandidates);
    let rootBestDist = Infinity;
    let rootBestNode = -1;
    for (const { node, distanceM } of startCandidates) {
      const cost = distanceM / this.accessSpeed;
      if (cost < dist[node.id]) {
        dist[node.id] = cost;
        heap.push(cost, node.id);
      }
    }

    const endCandidates = this.nearbyNodes(end, this.accessCandidates);
    const endCosts = new Map(endCandidates.map((c) => [c.node.id, c.distanceM / this.accessSpeed]));
    let bestTotal = Infinity;
    let endNode: GraphNode | null = null;
    let endAccessM = 0;

    while (heap.size > 0) {
      const top = heap.pop()!;
      if (top.cost > dist[top.value] + 1e-9) continue;
      const nodeId = top.value;
      const endCost = endCosts.get(nodeId);
      if (endCost !== undefined && top.cost + endCost < bestTotal) {
        bestTotal = top.cost + endCost;
        endNode = this.nodes[nodeId];
        endAccessM = endCandidates.find((c) => c.node.id === nodeId)!.distanceM;
      }
      // Small admissible lower bound: straight-line distance to the end at max travel speed.
      if (top.cost > bestTotal) break;
      for (const { edge, to } of this.adjacency[nodeId]) {
        const penalty = edge.kind === 'skate' && edge.lengthM >= 0.75 ? 12 + edge.lengthM * 1.5 : 0;
        const nextCost = top.cost + edge.timeS + penalty;
        if (nextCost < dist[to] - 1e-9) {
          dist[to] = nextCost;
          prevNode[to] = nodeId;
          prevEdge[to] = edge.id;
          heap.push(nextCost, to);
        }
      }
    }

    if (!endNode) return null;

    // Find the root node used for the start access.
    const pathEdges: GraphEdge[] = [];
    const pathNodes: number[] = [];
    let cursor = endNode.id;
    let guard = 0;
    while (cursor >= 0 && guard++ < this.nodes.length + 5) {
      pathNodes.push(cursor);
      const edgeId = prevEdge[cursor];
      if (edgeId < 0) {
        rootBestNode = cursor;
        rootBestDist = dist[cursor];
        break;
      }
      pathEdges.push(this.edges[edgeId]);
      cursor = prevNode[cursor];
    }
    pathEdges.reverse();
    pathNodes.reverse();
    if (rootBestNode < 0) return null;
    void rootBestDist;

    const rootNode = this.nodes[rootBestNode];
    const steps: RouteStep[] = [];

    // Start access (skate to the chosen graph node).
    const startAccessM = Math.hypot(rootNode.x - start.x, rootNode.z - start.z);
    if (startAccessM > 0.75) {
      const geometry = [{ ...start }, { x: rootNode.x, z: rootNode.z }];
      steps.push({
        kind: 'access',
        name: 'Approach · Not on a mapped trail',
        detail: formatMeters(startAccessM),
        instruction: `Not on a mapped trail · ${formatMeters(startAccessM)} to the trail`,
        lengthM: startAccessM,
        elevationDeltaM: rootNode.elevation - this.hill.terrain.elevationAt(start.x, start.z),
        timeS: startAccessM / this.accessSpeed,
        geometry,
      });
    }

    // Group consecutive edges of the same feature (or consecutive traverse edges).
    // Sub-metre traverse edges only transfer between a lift and run at the same point;
    // fold them into the surrounding steps instead of showing "Traverse 0 m".
    const usefulEdges = pathEdges.filter((edge) => !(edge.kind === 'skate' && edge.lengthM < 0.75));
    interface Group {
      kind: EdgeKind;
      featureId?: string;
      featureName?: string;
      difficulty?: string;
      aerialway?: string;
      edges: GraphEdge[];
      nodes: number[];
    }
    const groups: Group[] = [];
    for (const edge of usefulEdges) {
      const last = groups[groups.length - 1];
      const sameFeature = last && edge.kind !== 'skate' && last.kind === edge.kind && last.featureId === edge.featureId;
      const contiguousSkate = last && edge.kind === 'skate' && last.kind === 'skate';
      if (sameFeature || contiguousSkate) {
        last.edges.push(edge);
        last.nodes.push(edge.to);
      } else {
        groups.push({
          kind: edge.kind,
          featureId: edge.featureId,
          featureName: edge.featureName,
          difficulty: edge.difficulty,
          aerialway: edge.aerialway,
          edges: [edge],
          nodes: [edge.from, edge.to],
        });
      }
    }

    for (const group of groups) {
      const lengthM = group.edges.reduce((s, e) => s + e.lengthM, 0);
      const elevationDeltaM = group.edges.reduce((s, e) => s + e.elevationDeltaM, 0);
      const timeS = group.edges.reduce((s, e) => s + e.timeS, 0);
      const geometry = group.nodes.map((id) => ({ x: this.nodes[id].x, z: this.nodes[id].z }));
      const name = group.featureName ?? (group.kind === 'skate' ? 'Traverse' : 'Route');
      let detail = '';
      let instruction = name;
      if (group.kind === 'run') {
        detail = `${difficultyStyle(group.difficulty).label} · ${formatDistance(lengthM)}`;
        instruction = `Ski ${name}${group.difficulty ? ` (${difficultyStyle(group.difficulty).label})` : ''} — ${formatDistance(lengthM)}`;
      } else if (group.kind === 'lift') {
        detail = `Ride up · ${formatDistance(lengthM)}`;
        instruction = `Ride ${name} up — ${formatDistance(lengthM)}`;
      } else if (group.kind === 'hike') {
        detail = `On foot · ${formatDistance(lengthM)}`;
        instruction = `${name} — ${formatDistance(lengthM)} on foot`;
      } else if (group.kind === 'skate') {
        detail = `Skate / traverse · ${formatDistance(lengthM)}`;
        instruction = `Not on a mapped trail · ${formatDistance(lengthM)} between trails`;
      }
      steps.push({
        kind: group.kind,
        featureId: group.featureId,
        name,
        detail,
        instruction,
        difficulty: group.difficulty,
        lengthM,
        elevationDeltaM,
        timeS,
        geometry,
      });
    }

    // End access.
    const lastNode = endNode;
    const endAccessDistance = Math.hypot(lastNode.x - end.x, lastNode.z - end.z);
    if (endAccessDistance > 0.75) {
      steps.push({
        kind: 'access',
        name: 'Finish · Not on a mapped trail',
        detail: formatMeters(endAccessDistance),
        instruction: `Not on a mapped trail · ${formatMeters(endAccessDistance)} to the finish`,
        lengthM: endAccessDistance,
        elevationDeltaM: this.hill.terrain.elevationAt(end.x, end.z) - lastNode.elevation,
        timeS: endAccessDistance / this.accessSpeed,
        geometry: [{ x: lastNode.x, z: lastNode.z }, { ...end }],
      });
    }
    void endAccessM;

    // Assemble geometry and dedupe adjoining points.
    const geometry: Vec2[] = [];
    const pushPoint = (p: Vec2) => {
      const last = geometry[geometry.length - 1];
      if (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.05) geometry.push({ x: p.x, z: p.z });
    };
    pushPoint(start);
    for (const step of steps) {
      for (const p of step.geometry) pushPoint(p);
    }
    pushPoint(end);
    if (geometry.length === 1) geometry.push({ x: end.x, z: end.z });

    const profile = buildProfile(geometry, this.hill);
    let ascentM = 0;
    let descentM = 0;
    for (let i = 1; i < profile.length; i++) {
      const d = profile[i].elevation - profile[i - 1].elevation;
      if (d > 0) ascentM += d;
      else descentM -= d;
    }
    const lengthM = steps.reduce((s, st) => s + st.lengthM, 0);
    const timeS = steps.reduce((s, st) => s + st.timeS, 0);

    return {
      requestedStart: { ...start },
      requestedEnd: { ...end },
      geometry,
      steps,
      lengthM,
      timeS,
      descentM,
      ascentM,
      startElevation: this.hill.terrain.elevationAt(start.x, start.z),
      endElevation: this.hill.terrain.elevationAt(end.x, end.z),
      profile,
    };
  }

  /** Human-readable summary lines for a route (used by panels and tests). */
  describeRoute(route: SkiRoute): string[] {
    return [
      `Route: ${formatTime(route.timeS)} · ${formatDistance(route.lengthM)} · ${formatMeters(route.descentM)} descent`,
      ...route.steps.map((step, i) => `${i + 1}. ${step.instruction}`),
    ];
  }
}

export function buildProfile(geometry: Vec2[], hill: Hill): RouteProfilePoint[] {
  if (geometry.length === 0) return [];
  const terrain = hill.terrain;
  const points: RouteProfilePoint[] = [];
  let distance = 0;
  let prevElev = terrain.elevationAt(geometry[0].x, geometry[0].z);
  points.push({ distanceM: 0, elevation: prevElev });
  for (let i = 1; i < geometry.length; i++) {
    const a = geometry[i - 1];
    const b = geometry[i];
    const segment = Math.hypot(b.x - a.x, b.z - a.z);
    if (segment < 1e-6) continue;
    const parts = Math.max(1, Math.ceil(segment / 6));
    for (let k = 1; k <= parts; k++) {
      const t = k / parts;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const elevation = terrain.elevationAt(x, z);
      distance += segment / parts;
      prevElev = elevation;
      points.push({ distanceM: distance, elevation });
    }
  }
  void prevElev;
  return points;
}
