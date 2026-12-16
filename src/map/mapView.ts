/** Interactive pan/zoom trail map canvas. */

import type { Hill } from '../hill/loadHill';
import type { SkiRoute } from '../hill/router';
import type { HillFeature, Vec2 } from '../hill/types';
import {
  DEFAULT_LAYER_STATE,
  fitTransform,
  localToScreen,
  MapRenderer,
  screenToLocal,
  type MapLayerState,
  type MapRenderExtras,
  type MapTransform,
} from './mapRenderer';

export interface SkiMapViewCallbacks {
  onClick?: (local: Vec2, feature: HillFeature | null) => void;
  onHover?: (feature: HillFeature | null, clientX: number, clientY: number) => void;
}

export interface MapMarkers {
  start?: Vec2 | null;
  end?: Vec2 | null;
}

/** The part of the canvas other things cover, pixels from each side. */
export interface MapInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const MIN_SCALE = 0.5;
/** Trees and houses are drawn about this far from the hill's middle, so a view stays inside it. */
const SEEN_M = 1800;
const MAX_SCALE = 10;

export class SkiMapView {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: MapRenderer;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly hill: Hill;
  private readonly callbacks: SkiMapViewCallbacks;
  private readonly resizeObserver: ResizeObserver;
  private layers: MapLayerState = { ...DEFAULT_LAYER_STATE };
  private extras: MapRenderExtras = {};
  private transform: MapTransform = { scale: 1, offsetX: 0, offsetY: 0 };
  private cssWidth = 0;
  private cssHeight = 0;
  private dpr = 1;
  private fitted = false;
  private insets: MapInsets = { top: 0, right: 0, bottom: 0, left: 0 };
  /** True once the user pans or zooms, so window/viewport resizes keep their view. */
  private userAdjusted = false;
  private drag: {
    pointerId: number;
    lastX: number;
    lastY: number;
    totalX: number;
    totalY: number;
  } | null = null;

  constructor(container: HTMLElement, hill: Hill, callbacks: SkiMapViewCallbacks = {}) {
    this.hill = hill;
    this.callbacks = callbacks;
    this.renderer = new MapRenderer(hill);
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'map-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', `${hill.meta.name} trail map`);
    container.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
    this.renderer.onImageLoad(() => this.redraw());
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  get layersState(): MapLayerState {
    return { ...this.layers };
  }

  setLayers(partial: Partial<MapLayerState>): void {
    this.layers = { ...this.layers, ...partial };
    this.redraw();
  }

  setSelected(ids: string | readonly string[] | null): void {
    this.extras = { ...this.extras, selectedIds: new Set(typeof ids === 'string' ? [ids] : ids) };
    this.redraw();
  }

  /** Runs and lifts drawn faint and unnamed, as when a filter leaves them out. */
  setFaded(ids: Iterable<string>): void {
    this.extras = { ...this.extras, fadedIds: new Set(ids) };
    this.redraw();
  }

  setHighlight(id: string | null): void {
    this.extras = { ...this.extras, highlightIds: id ? new Set([id]) : new Set() };
    this.redraw();
  }

  setRoute(route: SkiRoute | null): void {
    this.extras = { ...this.extras, route };
    this.redraw();
  }

  setMarkers(markers: MapMarkers): void {
    this.extras = { ...this.extras, markers: { start: markers.start ?? null, end: markers.end ?? null } };
    this.redraw();
  }

  /** A point to show, such as the one a finger is on in a height profile. */
  setCursor(cursor: Vec2 | null): void {
    this.extras = { ...this.extras, cursor };
    this.redraw();
  }

  /** Says what covers the map. The hill is fitted and centred in what is left. */
  setInsets(insets: MapInsets): void {
    const same = (Object.keys(insets) as (keyof MapInsets)[]).every((side) => insets[side] === this.insets[side]);
    if (same) return;
    this.insets = { ...insets };
    this.extras = { ...this.extras, coveredBelow: insets.bottom };
    if (!this.userAdjusted) this.fit();
    this.redraw();
  }

  /** Moves the map, if it has to, so that a run or lift is in the clear part of it. */
  reveal(id: string): void {
    const line = [...this.hill.runs, ...this.hill.lifts].find((f) => f.id === id)?.local;
    if (!line?.length) return;
    const points = line.map((p) => localToScreen(this.transform, p));
    const { x, y, width, height } = this.clearArea();
    if (points.every((p) => p.x >= x && p.x <= x + width && p.y >= y && p.y <= y + height)) return;
    const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
    this.transform = {
      ...this.transform,
      offsetX: this.transform.offsetX + x + width / 2 - middle(points.map((p) => p.x)),
      offsetY: this.transform.offsetY + y + height / 2 - middle(points.map((p) => p.y)),
    };
    this.redraw();
  }

  private clearArea(): { x: number; y: number; width: number; height: number } {
    const { top, right, bottom, left } = this.insets;
    return {
      x: left,
      y: top,
      width: Math.max(1, this.cssWidth - left - right),
      height: Math.max(1, this.cssHeight - top - bottom),
    };
  }

  private fit(): void {
    const area = this.clearArea();
    // With next to nothing clear, as under a sheet pulled right up, the last view is the better one.
    if (this.fitted && Math.min(area.width, area.height) < 120) return;
    const padding = Math.min(40, Math.min(area.width, area.height) * 0.08);
    const { scale, offsetX, offsetY } = fitTransform(this.hill, area.width, area.height, padding);
    this.transform = { scale, offsetX: offsetX + area.x, offsetY: offsetY + area.y };
    this.fitted = true;
  }

  /** Project local coordinates to client (viewport) coordinates for tooltips. */
  localToClient(p: Vec2): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const screen = localToScreen(this.transform, p);
    return { x: rect.left + screen.x, y: rect.top + screen.y };
  }

  zoomBy(factor: number, atX?: number, atY?: number): void {
    if (this.cssWidth <= 0 || this.cssHeight <= 0) return;
    const area = this.clearArea();
    const centerX = atX ?? area.x + area.width / 2;
    const centerY = atY ?? area.y + area.height / 2;
    const nextScale = Math.max(MIN_SCALE, this.cssWidth / SEEN_M, Math.min(MAX_SCALE, this.transform.scale * factor));
    const local = screenToLocal(this.transform, centerX, centerY);
    this.transform = {
      scale: nextScale,
      offsetX: centerX - local.x * nextScale,
      offsetY: centerY - local.z * nextScale,
    };
    this.userAdjusted = true;
    this.redraw();
  }

  fitView(): void {
    if (this.cssWidth <= 0 || this.cssHeight <= 0) return;
    this.fit();
    this.userAdjusted = false;
    this.redraw();
  }

  destroy(): void {
    this.resizeObserver.disconnect();
    this.canvas.remove();
  }

  private resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssWidth = width;
    this.cssHeight = height;
    const bw = Math.round(width * this.dpr);
    const bh = Math.round(height * this.dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    if (width > 20 && height > 20 && (!this.fitted || !this.userAdjusted)) {
      this.fit();
    }
    this.redraw();
  }

  private redraw(): void {
    if (this.cssWidth <= 0 || this.cssHeight <= 0) return;
    // The middle of the view stays on the hill.
    const { scale } = this.transform;
    const { localWidth, localHeight } = this.hill.terrain;
    const area = this.clearArea();
    const keep = (offset: number, middle: number, extent: number) =>
      Math.max(middle - extent * scale, Math.min(middle, offset));
    this.transform = {
      scale,
      offsetX: keep(this.transform.offsetX, area.x + area.width / 2, localWidth),
      offsetY: keep(this.transform.offsetY, area.y + area.height / 2, localHeight),
    };
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.renderer.render(this.ctx, this.cssWidth, this.cssHeight, this.transform, this.layers, this.extras);
  }

  private canvasPoint(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.canvas.setPointerCapture(e.pointerId);
      this.drag = {
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY,
        totalX: 0,
        totalY: 0,
      };
      this.canvas.classList.add('is-dragging');
      e.preventDefault();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const p = this.canvasPoint(e);
      if (this.drag && this.drag.pointerId === e.pointerId) {
        const dx = e.clientX - this.drag.lastX;
        const dy = e.clientY - this.drag.lastY;
        this.drag.lastX = e.clientX;
        this.drag.lastY = e.clientY;
        this.drag.totalX += Math.abs(dx);
        this.drag.totalY += Math.abs(dy);
        if (this.drag.totalX + this.drag.totalY > 4) {
          this.transform = {
            ...this.transform,
            offsetX: this.transform.offsetX + dx,
            offsetY: this.transform.offsetY + dy,
          };
          this.userAdjusted = true;
          this.redraw();
          this.callbacks.onHover?.(null, 0, 0);
        }
        return;
      }
      const hit = this.renderer.hitTest(p.x, p.y, this.transform, this.layers);
      this.canvas.classList.toggle('is-hovering-feature', Boolean(hit));
      this.callbacks.onHover?.(hit?.feature ?? null, e.clientX, e.clientY);
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.drag || this.drag.pointerId !== e.pointerId) return;
      const wasClick = this.drag.totalX + this.drag.totalY <= 4;
      this.drag = null;
      this.canvas.classList.remove('is-dragging');
      if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
      if (wasClick) {
        const p = this.canvasPoint(e);
        const hit = this.renderer.hitTest(p.x, p.y, this.transform, this.layers);
        this.callbacks.onClick?.(screenToLocal(this.transform, p.x, p.y), hit?.feature ?? null);
      }
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);

    this.canvas.addEventListener('pointerleave', () => {
      if (!this.drag) {
        this.canvas.classList.remove('is-hovering-feature');
        this.callbacks.onHover?.(null, 0, 0);
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const p = this.canvasPoint(e);
        const factor = Math.exp(-e.deltaY * 0.0014);
        this.zoomBy(factor, p.x, p.y);
      },
      { passive: false },
    );

    this.canvas.addEventListener('dblclick', (e) => {
      e.preventDefault();
      this.fitView();
    });
  }
}
