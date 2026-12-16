/**
 * 2D trail-map renderer: the winter basemap (or a supplied ski-map image), runs at their
 * groomed width, lifts, labels, the planned route and markers.
 * Shared by the interactive map and the in-ride minimap.
 */

import type { Hill } from '../hill/loadHill';
import { difficultyStyle, formatDistance } from '../hill/format';
import { groomingOf } from '../hill/grooming';
import type { SkiRoute } from '../hill/router';
import type { HillFeature, Vec2 } from '../hill/types';
import { arrowsAlong, winterBasemapOf } from './winterBasemap';

export interface MapTransform {
  /** CSS pixels per local metre. */
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface MapLayerState {
  background: 'winter' | 'skimap';
  showRuns: boolean;
  showLifts: boolean;
  showLabels: boolean;
  showBoundary: boolean;
  showForest: boolean;
  showBuilt: boolean;
  showScale: boolean;
  /** The bottom corner the scale bar is in. */
  scaleSide: 'left' | 'right';
  /** Trees drawn standing, for a map that stays north-up. A map that turns gets crowns from above. */
  standingTrees: boolean;
}

export interface MapRenderExtras {
  selectedIds?: ReadonlySet<string>;
  highlightIds?: ReadonlySet<string>;
  fadedIds?: ReadonlySet<string>;
  route?: SkiRoute | null;
  markers?: { start?: Vec2 | null; end?: Vec2 | null };
  cursor?: Vec2 | null;
  /** Pixels at the bottom that something else covers. */
  coveredBelow?: number;
  player?: { x: number; z: number; heading: number } | null;
}

export interface MapFeatureHit {
  feature: HillFeature;
  distancePx: number;
}

export const DEFAULT_LAYER_STATE: MapLayerState = {
  background: 'winter',
  showRuns: true,
  showLifts: true,
  showLabels: true,
  showBoundary: true,
  showForest: true,
  showBuilt: true,
  showScale: true,
  scaleSide: 'right',
  standingTrees: true,
};

export const LIFT_COLOR = '#d81e28';
export const ROUTE_COLOR = '#7c3aed';
/** How strongly a line a filter leaves out is still drawn. */
const FADED = 0.22;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export function fitTransform(
  hill: Hill,
  width: number,
  height: number,
  padding = 34,
): MapTransform {
  const w = hill.terrain.localWidth;
  const h = hill.terrain.localHeight;
  const scale = Math.max(
    0.05,
    Math.min((width - padding * 2) / w, (height - padding * 2) / h),
  );
  return {
    scale,
    offsetX: (width - w * scale) / 2,
    offsetY: (height - h * scale) / 2,
  };
}

export function screenToLocal(transform: MapTransform, x: number, y: number): Vec2 {
  return {
    x: (x - transform.offsetX) / transform.scale,
    z: (y - transform.offsetY) / transform.scale,
  };
}

export function localToScreen(transform: MapTransform, p: Vec2): { x: number; y: number } {
  return {
    x: p.x * transform.scale + transform.offsetX,
    y: p.z * transform.scale + transform.offsetY,
  };
}

function distancePointToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-9) return Math.hypot(px - ax, pz - az);
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / len2, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function distanceToPolyline(p: Vec2, line: Vec2[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const d = distancePointToSegment(p.x, p.z, line[i - 1].x, line[i - 1].z, line[i].x, line[i].z);
    if (d < best) best = d;
  }
  return best;
}

function pointInPolygon(p: Vec2, ring: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** The point a share (0 to 1) of the way along a line. */
export function pointAlong(line: Vec2[], share: number): Vec2 {
  if (line.length === 0) return { x: 0, z: 0 };
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    total += Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
  }
  let remaining = total * share;
  for (let i = 1; i < line.length; i++) {
    const seg = Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z);
    if (seg >= remaining && seg > 0) {
      const t = remaining / seg;
      return {
        x: line[i - 1].x + (line[i].x - line[i - 1].x) * t,
        z: line[i - 1].z + (line[i].z - line[i - 1].z) * t,
      };
    }
    remaining -= seg;
  }
  return line[line.length - 1];
}

export class MapRenderer {
  readonly hill: Hill;
  private readonly basemap: ReturnType<typeof winterBasemapOf>;
  private skimapImage: HTMLImageElement | null = null;
  private skimapLoaded = false;
  private skimapFailed = false;
  private readonly imageListeners: (() => void)[] = [];

  constructor(hill: Hill) {
    this.hill = hill;
    this.basemap = winterBasemapOf(hill);
    if (hill.skimap) this.loadSkimap(hill.skimap.url);
  }

  onImageLoad(listener: () => void): void {
    this.imageListeners.push(listener);
  }

  get hasSkimap(): boolean {
    return Boolean(this.hill.skimap);
  }

  get skimapReady(): boolean {
    return this.skimapLoaded;
  }

  get skimapError(): boolean {
    return this.skimapFailed;
  }

  private loadSkimap(url: string): void {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      this.skimapImage = image;
      this.skimapLoaded = true;
      this.skimapFailed = false;
      for (const listener of this.imageListeners) listener();
    };
    image.onerror = () => {
      this.skimapFailed = true;
      for (const listener of this.imageListeners) listener();
    };
    image.src = url;
  }

  private tracePolyline(
    ctx: CanvasRenderingContext2D,
    line: Vec2[],
    transform: MapTransform,
  ): void {
    ctx.beginPath();
    line.forEach((p, i) => {
      const x = p.x * transform.scale + transform.offsetX;
      const y = p.z * transform.scale + transform.offsetY;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
  }

  private skimapRect(transform: MapTransform): { x: number; y: number; w: number; h: number } {
    const { terrain, projection } = this.hill;
    const bounds = this.hill.skimap?.bounds;
    if (bounds) {
      const nw = projection.toLocal(bounds.west, bounds.north);
      const se = projection.toLocal(bounds.east, bounds.south);
      return {
        x: nw.x * transform.scale + transform.offsetX,
        y: nw.z * transform.scale + transform.offsetY,
        w: (se.x - nw.x) * transform.scale,
        h: (se.z - nw.z) * transform.scale,
      };
    }
    return {
      x: transform.offsetX,
      y: transform.offsetY,
      w: terrain.localWidth * transform.scale,
      h: terrain.localHeight * transform.scale,
    };
  }

  private drawSkimapBackground(ctx: CanvasRenderingContext2D, transform: MapTransform): boolean {
    if (!this.skimapImage || !this.skimapLoaded) return false;
    const rect = this.skimapRect(transform);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.skimapImage, rect.x, rect.y, rect.w, rect.h);
    return true;
  }

  private drawBoundary(ctx: CanvasRenderingContext2D, transform: MapTransform): void {
    const boundary = this.hill.boundary;
    if (!boundary || boundary.local.length < 3) return;
    ctx.save();
    this.tracePolyline(ctx, boundary.local, transform);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 3.5;
    ctx.setLineDash([]);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(40, 93, 143, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();
  }

  private drawRun(
    ctx: CanvasRenderingContext2D,
    run: Hill['runs'][number],
    transform: MapTransform,
    extras: MapRenderExtras,
  ): void {
    const { scale, offsetX, offsetY } = transform;
    const style = difficultyStyle(run.difficulty);
    const marked = (extras.selectedIds?.has(run.id) ?? false) || (extras.highlightIds?.has(run.id) ?? false);
    const width = clamp(scale * 3.2, 3, 8);
    ctx.save();
    if (!marked && extras.fadedIds?.has(run.id)) ctx.globalAlpha = FADED;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (marked) {
      this.tracePolyline(ctx, run.local, transform);
      ctx.strokeStyle = 'rgba(14, 165, 233, 0.5)';
      ctx.lineWidth = groomingOf(run).halfWidthM * 2 * scale + 8;
      ctx.stroke();
    }
    this.tracePolyline(ctx, run.local, transform);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = width + 2.6;
    ctx.stroke();
    ctx.strokeStyle = style.color;
    ctx.lineWidth = width;
    ctx.stroke();

    // Which way is down, once there is room to say so.
    if (scale > 0.9) {
      const size = width * 0.44;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.4, width * 0.28);
      ctx.beginPath();
      for (const [x, z, dx, dz] of arrowsAlong(run.local, 46 / scale)) {
        const cx = x * scale + offsetX;
        const cy = z * scale + offsetY;
        ctx.moveTo(cx - dx * size - dz * size, cy - dz * size + dx * size);
        ctx.lineTo(cx + dx * size * 0.6, cy + dz * size * 0.6);
        ctx.lineTo(cx - dx * size + dz * size, cy - dz * size - dx * size);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** The groomed snow under the runs, at the width the ride uses. One shape, so crossings stay even. */
  private drawGroomed(ctx: CanvasRenderingContext2D, transform: MapTransform): void {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const edge of [true, false]) {
      ctx.strokeStyle = edge ? 'rgba(120, 146, 190, 0.55)' : '#ffffff';
      for (const run of this.hill.runs) {
        this.tracePolyline(ctx, run.local, transform);
        ctx.lineWidth = groomingOf(run).halfWidthM * 2 * transform.scale + (edge ? 1.6 : 0);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** A thin solid cable with a bar at every tower: nothing else on the map is drawn that way. */
  private drawLift(
    ctx: CanvasRenderingContext2D,
    lift: Hill['lifts'][number],
    transform: MapTransform,
    extras: MapRenderExtras,
  ): void {
    const { scale, offsetX, offsetY } = transform;
    const marked = (extras.selectedIds?.has(lift.id) ?? false) || (extras.highlightIds?.has(lift.id) ?? false);
    const width = clamp(scale * 1.1, 1.6, 2.6);
    const bar = clamp(scale * 3.4, 3.2, 6);
    ctx.save();
    if (!marked && extras.fadedIds?.has(lift.id)) ctx.globalAlpha = FADED;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (marked) {
      this.tracePolyline(ctx, lift.local, transform);
      ctx.strokeStyle = 'rgba(14, 165, 233, 0.5)';
      ctx.lineWidth = width + 9;
      ctx.stroke();
    }
    const cable = new Path2D();
    lift.local.forEach((p, i) => {
      const x = p.x * scale + offsetX;
      const y = p.z * scale + offsetY;
      if (i) cable.lineTo(x, y);
      else cable.moveTo(x, y);
    });
    for (const [x, z, dx, dz] of arrowsAlong(lift.local, Math.max(18, 15 / scale))) {
      const cx = x * scale + offsetX;
      const cy = z * scale + offsetY;
      cable.moveTo(cx - dz * bar, cy + dx * bar);
      cable.lineTo(cx + dz * bar, cy - dx * bar);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = width + 2.4;
    ctx.stroke(cable);
    ctx.strokeStyle = LIFT_COLOR;
    ctx.lineWidth = width;
    ctx.stroke(cable);

    // Filled where you get on, open where you get off.
    const size = clamp(scale * 3, 3.4, 5.5);
    for (const [end, boards] of [[lift.local[0], true], [lift.local[lift.local.length - 1], false]] as const) {
      ctx.beginPath();
      ctx.roundRect(end.x * scale + offsetX - size, end.z * scale + offsetY - size, size * 2, size * 2, 1.6);
      ctx.fillStyle = boards ? LIFT_COLOR : '#ffffff';
      ctx.strokeStyle = boards ? '#ffffff' : LIFT_COLOR;
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Names along their lines. One that would sit on another moves along its line, or is left out. */
  private drawLabels(
    ctx: CanvasRenderingContext2D,
    transform: MapTransform,
    layers: MapLayerState,
    extras: MapRenderExtras,
  ): void {
    const { scale, offsetX, offsetY } = transform;
    const marked = (id: string) => (extras.selectedIds?.has(id) ?? false) || (extras.highlightIds?.has(id) ?? false);
    const named = (f: HillFeature, at: number) => marked(f.id) || (scale > at && !extras.fadedIds?.has(f.id));
    const features: HillFeature[] = [];
    if (layers.showRuns) features.push(...this.hill.runs.filter((run) => named(run, 0.55)));
    if (layers.showLifts) features.push(...this.hill.lifts.filter((lift) => named(lift, 0.8)));
    // The chosen one first, then those with a name of their own.
    const rank = (f: HillFeature) => (marked(f.id) ? 0 : f.name ? 1 : f.kind === 'lift' ? 2 : 3);
    features.sort((a, b) => rank(a) - rank(b));

    const taken: [number, number, number, number][] = [];
    for (const pin of [extras.markers?.start, extras.markers?.end]) {
      if (pin) taken.push([pin.x * scale + offsetX - 12, pin.z * scale + offsetY - 12, 24, 24]);
    }
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const feature of features) {
      const chosen = marked(feature.id);
      const size = chosen ? 13 : 11;
      ctx.font = `${chosen ? 700 : 600} ${size}px Inter, ui-sans-serif, system-ui, -apple-system, sans-serif`;
      const w = ctx.measureText(feature.displayName).width + 8;
      const h = size + 5;
      for (const share of [0.5, 0.34, 0.66, 0.2, 0.8]) {
        const at = pointAlong(feature.local, share);
        const x = at.x * scale + offsetX;
        const y = at.z * scale + offsetY - 11;
        const box: [number, number, number, number] = [x - w / 2, y - h / 2, w, h];
        const clear = taken.every(
          (t) => box[0] + w <= t[0] || t[0] + t[2] <= box[0] || box[1] + h <= t[1] || t[1] + t[3] <= box[1],
        );
        if (!clear && !chosen) continue;
        taken.push(box);
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.strokeText(feature.displayName, x, y);
        ctx.fillStyle = chosen
          ? '#0f3f6b'
          : feature.kind === 'lift'
            ? LIFT_COLOR
            : difficultyStyle(feature.difficulty).color;
        ctx.fillText(feature.displayName, x, y);
        break;
      }
    }
    ctx.restore();
  }

  render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    transform: MapTransform,
    layers: MapLayerState = DEFAULT_LAYER_STATE,
    extras: MapRenderExtras = {},
  ): void {
    ctx.clearRect(0, 0, width, height);
    const drewSkimap = layers.background === 'skimap' && this.drawSkimapBackground(ctx, transform);
    if (!drewSkimap) {
      this.basemap.draw(ctx, width, height, transform, {
        built: layers.showBuilt,
        trees: layers.showForest,
        standing: layers.standingTrees,
      });
      if (layers.showRuns) this.drawGroomed(ctx, transform);
    }
    if (layers.showBoundary) this.drawBoundary(ctx, transform);

    // Runs first, lifts above them, route above everything map-data related.
    if (layers.showRuns) {
      for (const run of this.hill.runs) this.drawRun(ctx, run, transform, extras);
    }
    if (layers.showLifts) {
      for (const lift of this.hill.lifts) this.drawLift(ctx, lift, transform, extras);
    }

    // Route overlay.
    const route = extras.route;
    if (route && route.geometry.length > 1) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      this.tracePolyline(ctx, route.geometry, transform);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.lineWidth = clamp(transform.scale * 3.2, 4, 9) + 3;
      ctx.stroke();
      this.tracePolyline(ctx, route.geometry, transform);
      ctx.strokeStyle = ROUTE_COLOR;
      ctx.lineWidth = clamp(transform.scale * 3.2, 4, 8);
      ctx.stroke();
      ctx.restore();
    }

    if (layers.showLabels) this.drawLabels(ctx, transform, layers, extras);

    // Route markers.
    if (extras.markers?.start) this.drawPin(ctx, extras.markers.start, transform, '#16a34a', 'S');
    if (extras.markers?.end) this.drawPin(ctx, extras.markers.end, transform, '#be123c', 'E');

    if (extras.cursor) {
      const at = localToScreen(transform, extras.cursor);
      ctx.beginPath();
      ctx.arc(at.x, at.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0f3f6b';
      ctx.lineWidth = 3;
      ctx.fill();
      ctx.stroke();
    }

    // Player arrow (minimap / ride).
    if (extras.player) this.drawPlayer(ctx, extras.player, transform);

    // Scale bar bottom-left of map.
    if (layers.showScale) this.drawScaleBar(ctx, width, height - (extras.coveredBelow ?? 0), transform, layers.scaleSide);
  }

  private drawPin(
    ctx: CanvasRenderingContext2D,
    p: Vec2,
    transform: MapTransform,
    color: string,
    label: string,
  ): void {
    const x = p.x * transform.scale + transform.offsetX;
    const y = p.z * transform.scale + transform.offsetY;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + 0.5);
    ctx.restore();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    player: { x: number; z: number; heading: number },
    transform: MapTransform,
  ): void {
    const x = player.x * transform.scale + transform.offsetX;
    const y = player.z * transform.scale + transform.offsetY;
    // heading: forward = (sin heading, cos heading) in local x/z.
    const fx = Math.sin(player.heading);
    const fz = Math.cos(player.heading);
    const rx = -fz;
    const rz = fx;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(14, 165, 233, 0.18)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + fx * 10, y + fz * 10);
    ctx.lineTo(x - fx * 6 + rx * 6, y - fz * 6 + rz * 6);
    ctx.lineTo(x - fx * 3, y - fz * 3);
    ctx.lineTo(x - fx * 6 - rx * 6, y - fz * 6 - rz * 6);
    ctx.closePath();
    ctx.fillStyle = '#0ea5e9';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();
  }

  private drawScaleBar(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    transform: MapTransform,
    side: 'left' | 'right',
  ): void {
    const targetM = 100;
    const barW = targetM * transform.scale;
    if (barW < 24 || barW > width * 0.5) return;
    const x = side === 'left' ? 18 : width - barW - 18;
    const y = height - 20;
    ctx.save();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath();
    ctx.moveTo(x, y + 1);
    ctx.lineTo(x + barW, y + 1);
    ctx.stroke();
    ctx.strokeStyle = '#0f3f6b';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + barW, y);
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y + 4);
    ctx.moveTo(x + barW, y - 4);
    ctx.lineTo(x + barW, y + 4);
    ctx.stroke();
    ctx.font = '600 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.strokeText(formatDistance(targetM), x + barW / 2, y - 5);
    ctx.fillStyle = '#0f3f6b';
    ctx.fillText(formatDistance(targetM), x + barW / 2, y - 5);
    ctx.restore();
  }

  hitTest(screenX: number, screenY: number, transform: MapTransform, layers: MapLayerState): MapFeatureHit | null {
    const p = screenToLocal(transform, screenX, screenY);
    let best: MapFeatureHit | null = null;
    const consider = (feature: HillFeature) => {
      const line = feature.local;
      if (line.length < 2) return;
      const distM = distanceToPolyline(p, line);
      const distPx = distM * transform.scale;
      if (distPx <= 14 && (!best || distPx < best.distancePx)) {
        best = { feature, distancePx: distPx };
      }
    };
    if (layers.showRuns) for (const run of this.hill.runs) consider(run);
    if (layers.showLifts) for (const lift of this.hill.lifts) consider(lift);
    return best;
  }

  /** Whether a local point is inside the hill boundary (used for snapping decisions). */
  containsPoint(p: Vec2): boolean {
    const boundary = this.hill.boundary;
    if (!boundary) return this.hill.terrain.contains(p.x, p.z);
    return pointInPolygon(p, boundary.local);
  }
}
