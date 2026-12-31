/**
 * App shell: wires the interactive trail map, route planner, feature browser,
 * terrain metadata, layer controls and the 3D ride view together.
 */

import { RideView, type RideStartOptions } from '../game/rideView';
import {
  DIFFICULTY_ORDER,
  aerialwayLabel,
  difficultyStyle,
  formatDistance,
  formatMeters,
  formatTime,
} from '../hill/format';
import type { Hill } from '../hill/loadHill';
import { SkiRouter, type RouteStep, type SkiRoute } from '../hill/router';
import { groupedRuns, hillPlaces, rideAlongRoute, rideFromRun, type Place } from '../hill/places';
import type { HillFeature, RunInfo, Vec2 } from '../hill/types';
import { DEFAULT_LAYER_STATE, LIFT_COLOR, ROUTE_COLOR, type MapLayerState } from '../map/mapRenderer';
import { SkiMapView } from '../map/mapView';
import type { OpenAt } from '../openAt';

type Mode = 'map' | 'ride';
type PickTarget = 'start' | 'end';

const CUSTOM_SELECT_VALUE = 'custom';
const DEFAULT_ROUTE_EMPTY =
  'Choose a start and finish, then find the quickest way there by ski and lift.';

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function difficultyRank(difficulty: string): number {
  const order = DIFFICULTY_ORDER as readonly string[];
  const index = order.indexOf(difficulty);
  return index < 0 ? order.length : index;
}

export class SkiHillApp {
  private readonly root: HTMLElement;
  private readonly hill: Hill;
  private readonly router: SkiRouter;
  private readonly pistes: ReturnType<typeof groupedRuns>;
  private readonly mapView!: SkiMapView;
  private rideView: RideView | null = null;
  private readonly pois: Place[];

  private mode: Mode = 'map';
  private layers: MapLayerState = { ...DEFAULT_LAYER_STATE };
  private route: SkiRoute | null = null;
  private selectedFeature: HillFeature | null = null;
  private hoveredId: string | null = null;
  private pickTarget: PickTarget | null = null;
  private pendingRide: RideStartOptions | null = null;

  private startPoint: Vec2 = { x: 0, z: 0 };
  private endPoint: Vec2 = { x: 0, z: 0 };
  private startLabel = 'Start';
  private endLabel = 'Finish';

  // DOM references (filled after the shell HTML is inserted).
  private readonly workspace!: HTMLElement;
  private readonly panelMap!: HTMLElement;
  private readonly panelRide!: HTMLElement;
  private readonly rideMount!: HTMLElement;
  private readonly mapStage!: HTMLElement;
  private readonly mapTooltip!: HTMLElement;
  private readonly pickBanner!: HTMLElement;
  private readonly pickBannerText!: HTMLElement;
  private readonly modeTabs!: NodeListOf<HTMLButtonElement>;
  private readonly startSelect!: HTMLSelectElement;
  private readonly endSelect!: HTMLSelectElement;
  private readonly routeResult!: HTMLElement;
  private readonly routeEmpty!: HTMLElement;
  private readonly detailCard!: HTMLElement;
  private readonly runsList!: HTMLElement;
  private readonly liftsList!: HTMLElement;
  private readonly layerInputs!: NodeListOf<HTMLInputElement>;
  private readonly bgButtons!: NodeListOf<HTMLButtonElement>;
  private readonly skimapStatus!: HTMLElement;

  constructor(root: HTMLElement, hill: Hill, openAt: OpenAt, private readonly music: readonly string[] = []) {
    this.root = root;
    this.hill = hill;
    this.pistes = groupedRuns(hill.runs);
    this.router = new SkiRouter(hill);

    root.innerHTML = this.shellHtml();

    const ref = <T extends Element>(selector: string): T => {
      const el = root.querySelector<T>(selector);
      if (!el) throw new Error(`App shell is missing ${selector}`);
      return el;
    };

    this.workspace = ref<HTMLElement>('.workspace');
    this.panelMap = ref<HTMLElement>('#panel-map');
    this.panelRide = ref<HTMLElement>('#panel-ride');
    this.rideMount = ref<HTMLElement>('#ride-mount');
    this.mapStage = ref<HTMLElement>('#map-stage');
    this.mapTooltip = ref<HTMLElement>('.map-tooltip');
    this.pickBanner = ref<HTMLElement>('.map-pick-banner');
    this.pickBannerText = ref<HTMLElement>('.map-pick-banner-text');
    this.modeTabs = root.querySelectorAll<HTMLButtonElement>('.mode-tab');
    this.startSelect = ref<HTMLSelectElement>('#route-start');
    this.endSelect = ref<HTMLSelectElement>('#route-end');
    this.routeResult = ref<HTMLElement>('#route-result');
    this.routeEmpty = ref<HTMLElement>('#route-empty');
    this.detailCard = ref<HTMLElement>('#feature-detail');
    this.runsList = ref<HTMLElement>('#runs-list');
    this.liftsList = ref<HTMLElement>('#lifts-list');
    this.layerInputs = root.querySelectorAll<HTMLInputElement>('input[data-layer]');
    this.bgButtons = root.querySelectorAll<HTMLButtonElement>('[data-bg]');
    this.skimapStatus = ref<HTMLElement>('#skimap-status');

    this.pois = hillPlaces(hill);
    const [{ point: summit }, { point: base }] = this.pois;
    this.buildSelects();

    this.mapView = new SkiMapView(this.mapStage, hill, {
      onClick: (point, feature) => this.handleMapClick(point, feature),
      onHover: (feature, clientX, clientY) => this.handleMapHover(feature, clientX, clientY),
    });
    this.mapView.renderer.onImageLoad(() => {
      this.updateBgButtons();
      this.updateSkimapStatus();
    });

    this.startPoint = summit;
    this.startLabel = this.pois[0].label;
    this.endPoint = base;
    this.endLabel = 'Base';
    this.startSelect.value = 'hill:summit';
    this.endSelect.value = 'hill:base';

    this.renderHillMeta();
    this.renderLists();
    this.renderDetail();
    this.syncMarkers();
    this.bindEvents();
    this.updateBgButtons();
    this.updateSkimapStatus();
    this.computeRoute();

    if (openAt.ride) {
      const run = hill.runs.find((r) => r.osmWayId === openAt.runWayId);
      this.requestRide(run ? rideFromRun(run) : {});
    }
  }

  // ---- shell ----

  private shellHtml(): string {
    const { meta, stats } = this.hill;
    const title = escapeHtml(meta.name);
    const subtitle = escapeHtml(meta.region ?? '');
    const skimapConfigured = Boolean(this.hill.skimap);
    const runsCount = this.pistes.length;
    const liftsCount = this.hill.lifts.length;

    return `
      <div class="app">
        <header class="topbar">
          <div class="brand">
            <span class="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 32 32" width="26" height="26" fill="none">
                <path d="M3 25 12.5 8.5 18 17l3.2-4.6L29 25Z" fill="#ffffff" />
                <path d="m10.2 12.5 2.3 3.7 2.2-2.1 2.1 3.1-2.2 2.4-4.8-4.5Z" fill="#bae6fd" />
                <circle cx="24.5" cy="7.5" r="3" fill="#7dd3fc" />
              </svg>
            </span>
            <div class="brand-text">
              <h1 class="brand-title">${title}</h1>
              <p class="brand-sub">${subtitle}</p>
            </div>
          </div>
          <nav class="mode-tabs" role="tablist" aria-label="View mode">
            <button
              type="button"
              role="tab"
              class="mode-tab is-active"
              id="tab-map"
              data-mode="map"
              aria-selected="true"
              aria-controls="panel-map"
            >Trail map</button>
            <button
              type="button"
              role="tab"
              class="mode-tab"
              id="tab-ride"
              data-mode="ride"
              aria-selected="false"
              aria-controls="panel-ride"
            >Ride 3D</button>
          </nav>
          <div class="topbar-stats" aria-label="Quick hill stats">
            <span class="chip"><strong>${formatMeters(stats.verticalDropM, 1)}</strong> vertical</span>
            <span class="chip"><strong>${runsCount}</strong> runs</span>
            <span class="chip"><strong>${stats.lifts}</strong> lifts</span>
          </div>
        </header>

        <main class="workspace">
          <section class="map-pane" id="panel-map" role="tabpanel" aria-labelledby="tab-map">
            <div class="map-stage" id="map-stage">
              <div class="map-legend" aria-label="Map legend">
                <span class="legend-title">Legend</span>
                <span class="legend-row"><i class="swatch swatch-easy"></i>Easy run</span>
                <span class="legend-row"><i class="swatch swatch-intermediate"></i>Intermediate run</span>
                <span class="legend-row"><i class="swatch swatch-advanced"></i>Advanced run</span>
                <span class="legend-row"><i class="swatch swatch-lift"></i>Lift</span>
                <span class="legend-row"><i class="swatch swatch-route"></i>Planned route</span>
                <span class="legend-row"><i class="swatch swatch-pin"></i>Start / finish pin</span>
              </div>
              <div class="map-toolbar" role="group" aria-label="Map zoom">
                <button type="button" class="icon-btn" data-map-action="zoom-in" aria-label="Zoom in" title="Zoom in">+</button>
                <button type="button" class="icon-btn" data-map-action="zoom-out" aria-label="Zoom out" title="Zoom out">−</button>
                <button type="button" class="icon-btn" data-map-action="fit" aria-label="Fit hill to view" title="Fit hill to view">⤢</button>
              </div>
              <div class="map-pick-banner" hidden>
                <span class="map-pick-banner-text"></span>
                <button type="button" class="pick-cancel" data-pick-cancel aria-label="Cancel picking">Cancel</button>
              </div>
              <div class="map-tooltip" role="tooltip" hidden></div>
            </div>
          </section>

          <section class="ride-pane" id="panel-ride" role="tabpanel" aria-labelledby="tab-ride" hidden>
            <div class="ride-mount" id="ride-mount"></div>
          </section>

          <aside class="sidebar" aria-label="Hill details, route planner and layers">
            <section class="panel" aria-labelledby="planner-heading">
              <div class="panel-head">
                <h2 id="planner-heading">Route planner</h2>
                <button type="button" class="link-btn" data-action="swap" title="Swap start and finish">Swap</button>
              </div>
              <div class="route-form">
                <div class="route-field">
                  <span class="route-dot route-dot-start" aria-hidden="true">S</span>
                  <label class="sr-only" for="route-start">Start</label>
                  <select id="route-start" class="select"></select>
                  <button type="button" class="icon-btn icon-btn-sm" data-pick="start" aria-label="Pick start point on map" aria-pressed="false" title="Pick start point on map">◎</button>
                </div>
                <div class="route-field">
                  <span class="route-dot route-dot-end" aria-hidden="true">E</span>
                  <label class="sr-only" for="route-end">Finish</label>
                  <select id="route-end" class="select"></select>
                  <button type="button" class="icon-btn icon-btn-sm" data-pick="end" aria-label="Pick finish point on map" aria-pressed="false" title="Pick finish point on map">◎</button>
                </div>
                <div class="route-actions">
                  <button type="button" class="btn btn-primary" data-action="find-route">Find route</button>
                  <button type="button" class="btn btn-ghost" data-action="clear-route">Clear</button>
                </div>
              </div>
              <div class="route-empty" id="route-empty">${DEFAULT_ROUTE_EMPTY}</div>
              <div class="route-result" id="route-result" hidden></div>
            </section>

            <section class="panel detail-card" id="feature-detail" aria-live="polite" hidden></section>

            <section class="panel" aria-labelledby="trails-heading">
              <div class="panel-head">
                <h2 id="trails-heading">Trails &amp; lifts</h2>
                <span class="count-chip">${runsCount + liftsCount} features</span>
              </div>
              <h3 class="list-heading">Runs <span class="count-pill">${runsCount}</span></h3>
              <div class="feature-list" id="runs-list"></div>
              <h3 class="list-heading">Lifts <span class="count-pill">${liftsCount}</span></h3>
              <div class="feature-list" id="lifts-list"></div>
            </section>

            <section class="panel" aria-labelledby="hill-heading">
              <div class="panel-head">
                <h2 id="hill-heading">Hill &amp; terrain</h2>
              </div>
              <div id="hill-stats"></div>
              <h3 class="list-heading">Terrain metadata</h3>
              <dl class="meta-list" id="terrain-meta"></dl>
              <h3 class="list-heading">Sources</h3>
              <ul class="attribution-list" id="attribution-list"></ul>
            </section>

            <section class="panel" aria-labelledby="layers-heading">
              <div class="panel-head">
                <h2 id="layers-heading">Layers &amp; ski map</h2>
              </div>
              <div class="layer-grid">
                <label class="check"><input type="checkbox" data-layer="showRuns" checked /><span>Runs</span></label>
                <label class="check"><input type="checkbox" data-layer="showLifts" checked /><span>Lifts</span></label>
                <label class="check"><input type="checkbox" data-layer="showLabels" checked /><span>Labels</span></label>
                <label class="check"><input type="checkbox" data-layer="showBoundary" checked /><span>${this.hill.meta.boundary?.approximate ? 'Approximate model extent' : 'Hill boundary'}</span></label>
                <label class="check"><input type="checkbox" data-layer="showForest" checked /><span>Forest</span></label>
                <label class="check"><input type="checkbox" data-layer="showBuilt" checked /><span>Buildings &amp; roads</span></label>
              </div>
              ${
                skimapConfigured
                  ? `<div class="field-label">Map background</div>
              <div class="segmented" role="group" aria-label="Map background">
                <button type="button" class="segmented-btn is-active" data-bg="winter" aria-pressed="true">Winter map</button>
                <button type="button" class="segmented-btn" data-bg="skimap" aria-pressed="false">Ski map</button>
              </div>`
                  : ''
              }
              <p class="hint" id="skimap-status"></p>
            </section>
          </aside>
        </main>
      </div>`;
  }

  // ---- data prep ----

  private buildSelects(): void {
    const groups = new Map<string, Place[]>();
    for (const poi of this.pois) {
      const list = groups.get(poi.group) ?? [];
      list.push(poi);
      groups.set(poi.group, list);
    }
    let options = `<option value="${CUSTOM_SELECT_VALUE}" disabled>Picked point on map</option>`;
    for (const [group, list] of groups) {
      options += `<optgroup label="${escapeHtml(group)}">`;
      for (const poi of list) {
        options += `<option value="${escapeHtml(poi.id)}">${escapeHtml(poi.label)}</option>`;
      }
      options += '</optgroup>';
    }
    this.startSelect.innerHTML = options;
    this.endSelect.innerHTML = options;
  }

  private renderHillMeta(): void {
    const { meta, terrain } = this.hill;
    const stats = meta.stats;
    const tmeta = meta.terrain;
    const tstats = tmeta.stats;

    const statsEl = this.root.querySelector<HTMLElement>('#hill-stats');
    if (statsEl) {
      const entries: { key: string; label: string; color: string }[] = [
        { key: 'easy', label: 'Easy', color: difficultyStyle('easy').color },
        { key: 'intermediate', label: 'Intermediate', color: difficultyStyle('intermediate').color },
        { key: 'advanced', label: 'Advanced', color: difficultyStyle('advanced').color },
        { key: 'expert', label: 'Expert', color: difficultyStyle('expert').color },
        { key: 'unknown', label: 'Unrated', color: difficultyStyle('unknown').color },
      ];
      const counts = entries.map((e) => ({
        ...e,
        count: this.pistes.filter((p) => difficultyStyle(p.difficulty).key === e.key).length,
      }));
      const total = Math.max(1, counts.reduce((sum, c) => sum + c.count, 0));
      const bar = counts
        .filter((c) => c.count > 0)
        .map(
          (c) =>
            `<span style="flex:${c.count / total} 1 0;background:${c.color}" title="${c.label}: ${c.count}"></span>`,
        )
        .join('');
      const legend = counts
        .filter((c) => c.count > 0)
        .map(
          (c) =>
            `<span class="difficulty-key"><i style="background:${c.color}"></i>${c.label} <strong>${c.count}</strong></span>`,
        )
        .join('');
      const liftBreakdown = Object.entries(stats.liftsByType)
        .map(([type, count]) => `${count}× ${aerialwayLabel(type)}`)
        .join(' · ');

      statsEl.innerHTML = `
        <div class="stat-grid">
          <div class="stat"><span>Vertical drop</span><strong>${formatMeters(stats.verticalDropM, 1)}</strong></div>
          <div class="stat"><span>Summit</span><strong>${formatMeters(stats.summitElevation)}</strong></div>
          <div class="stat"><span>Base</span><strong>${formatMeters(stats.baseElevation)}</strong></div>
          <div class="stat"><span>Area</span><strong>${stats.areaHa.toFixed(1)} ha</strong></div>
          <div class="stat"><span>Piste</span><strong>${stats.totalPisteKm.toFixed(2)} km</strong></div>
          <div class="stat"><span>Longest section</span><strong>${formatDistance(stats.longestRunM)}</strong></div>
        </div>
        <div class="difficulty-bar" role="img" aria-label="Run difficulty mix">${bar}</div>
        <div class="difficulty-legend">${legend}</div>
        <p class="hint">${stats.lifts} lift${stats.lifts === 1 ? '' : 's'}${liftBreakdown ? ` · ${escapeHtml(liftBreakdown)}` : ''} · ${stats.areaAcres.toFixed(1)} acres</p>
      `;
    }

    const metaEl = this.root.querySelector<HTMLElement>('#terrain-meta');
    if (metaEl) {
      const bounds = tmeta.bounds;
      const rows: [string, string][] = [
        ['Grid', `${terrain.width} × ${terrain.height} cells · ${terrain.pixelSize} m pixel`],
        ['Extent', `${Math.round(terrain.localWidth)} × ${Math.round(terrain.localHeight)} m`],
        ['Encoding', `Int16 decimetres · base ${tmeta.baseElevation.toFixed(1)} m`],
        ['Projection', `WGS 84 / UTM ${tmeta.utm.zone}${tmeta.utm.northern ? 'N' : 'S'}`],
        ['UTM origin', `${Math.round(tmeta.utm.west)} E, ${Math.round(tmeta.utm.north)} N`],
        [
          'Bounds',
          `${bounds.west.toFixed(5)}, ${bounds.south.toFixed(5)} → ${bounds.east.toFixed(5)}, ${bounds.north.toFixed(5)}`,
        ],
        ['Elevation range', `${formatMeters(tstats.minElevation, 1)} – ${formatMeters(tstats.maxElevation, 1)}`],
        ['Grid range', `${formatMeters(tstats.gridMinElevation, 1)} – ${formatMeters(tstats.gridMaxElevation, 1)}`],
        ['Mean slope', `${tstats.meanSlopeDeg.toFixed(1)}° · p95 ${tstats.steepestSlopeDegP95.toFixed(1)}°`],
        ['Centre', `${meta.center.lat.toFixed(5)}, ${meta.center.lon.toFixed(5)}`],
      ];
      if (this.hill.buildings.length > 0 || this.hill.roads.length > 0) {
        rows.push([
          'Surroundings',
          `${this.hill.buildings.length} buildings · ${this.hill.roads.length} road segments`,
        ]);
      }
      metaEl.innerHTML = rows
        .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
        .join('');
    }

    const attributionEl = this.root.querySelector<HTMLElement>('#attribution-list');
    if (attributionEl) {
      const items = meta.attribution ?? [];
      if (items.length === 0) {
        attributionEl.innerHTML = '<li>Trail and terrain data supplied with the hill package.</li>';
      } else {
        attributionEl.innerHTML = items
          .map((item) => {
            const name = item.url
              ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.name)}</a>`
              : `<strong>${escapeHtml(item.name)}</strong>`;
            return `<li>${name}${item.data ? ` — ${escapeHtml(item.data)}` : ''} <span class="licence">${escapeHtml(item.licence)}</span></li>`;
          })
          .join('');
      }
    }
  }

  // ---- events ----

  private bindEvents(): void {
    this.modeTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        this.setMode(tab.dataset.mode === 'ride' ? 'ride' : 'map');
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-map-action]').forEach((button) => {
      button.addEventListener('click', () => this.handleMapAction(button.dataset.mapAction ?? ''));
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((button) => {
      button.addEventListener('click', () => {
        const target: PickTarget = button.dataset.pick === 'end' ? 'end' : 'start';
        this.togglePick(target);
      });
    });

    this.pickBanner.querySelector<HTMLButtonElement>('[data-pick-cancel]')?.addEventListener('click', () => {
      this.setPick(null);
    });

    this.startSelect.addEventListener('change', () => this.applySelect('start'));
    this.endSelect.addEventListener('change', () => this.applySelect('end'));

    this.root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      const actionEl = target?.closest<HTMLElement>('[data-action]');
      const action = actionEl?.dataset.action;
      if (!action) return;
      switch (action) {
        case 'swap':
          this.swapEndpoints();
          break;
        case 'find-route':
          this.computeRoute();
          break;
        case 'clear-route':
          this.clearRoute();
          break;
        case 'ride-route':
        case 'watch-route':
          if (this.route) this.requestRide({ ...rideAlongRoute(this.route, `${this.startLabel} → ${this.endLabel}`), watch: action === 'watch-route' });
          break;
        case 'ride-run':
        case 'watch-run':
          if (this.selectedFeature?.kind === 'run') {
            this.requestRide({ ...rideFromRun(this.selectedFeature), watch: action === 'watch-run' });
          }
          break;
        case 'close-detail':
          this.selectFeature(null);
          break;
        case 'back-to-map':
          this.setMode('map');
          break;
        default:
          break;
      }
    });

    const onFeatureClick = (event: Event) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-feature-id]');
      const id = target?.dataset.featureId;
      if (id) this.selectFeature(this.findFeature(id));
    };
    this.runsList.addEventListener('click', onFeatureClick);
    this.liftsList.addEventListener('click', onFeatureClick);

    this.routeResult.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-feature-id]');
      const id = target?.dataset.featureId;
      if (id) this.selectFeature(this.findFeature(id));
    });

    const onListHover = (event: Event) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-feature-id]');
      this.setHover(target?.dataset.featureId ?? null);
    };
    this.runsList.addEventListener('mouseover', onListHover);
    this.runsList.addEventListener('mouseleave', () => this.setHover(null));
    this.liftsList.addEventListener('mouseover', onListHover);
    this.liftsList.addEventListener('mouseleave', () => this.setHover(null));

    this.layerInputs.forEach((input) => {
      input.addEventListener('change', () => this.readLayerInputs());
    });

    this.bgButtons.forEach((button) => {
      button.addEventListener('click', () => {
        this.setBackground(button.dataset.bg === 'skimap' ? 'skimap' : 'winter');
      });
    });

    window.addEventListener('resize', () => {
      if (this.route) this.drawProfile();
    });
  }

  private handleMapAction(action: string): void {
    if (action === 'zoom-in') this.mapView.zoomBy(1.35);
    else if (action === 'zoom-out') this.mapView.zoomBy(1 / 1.35);
    else if (action === 'fit') this.mapView.fitView();
  }

  private readLayerInputs(): void {
    const next: MapLayerState = { ...this.layers };
    for (const input of this.layerInputs) {
      switch (input.dataset.layer) {
        case 'showRuns':
          next.showRuns = input.checked;
          break;
        case 'showLifts':
          next.showLifts = input.checked;
          break;
        case 'showLabels':
          next.showLabels = input.checked;
          break;
        case 'showBoundary':
          next.showBoundary = input.checked;
          break;
        case 'showForest':
          next.showForest = input.checked;
          break;
        case 'showBuilt':
          next.showBuilt = input.checked;
          break;
        default:
          break;
      }
    }
    this.layers = next;
    this.mapView.setLayers(next);
  }

  private setBackground(background: MapLayerState['background']): void {
    if (this.layers.background === background) return;
    this.layers = { ...this.layers, background };
    this.mapView.setLayers({ background });
    this.updateBgButtons();
    this.updateSkimapStatus();
  }

  private updateBgButtons(): void {
    this.bgButtons.forEach((button) => {
      const active = button.dataset.bg === this.layers.background;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  private updateSkimapStatus(): void {
    const { renderer } = this.mapView;
    const { skimap } = this.hill;
    let text = this.hill.meta.attribution?.some((source) => source.id === 'chmv2')
      ? 'NRCan terrain and estimated tree heights from Meta and WRI. OpenStreetMap trails, roads and buildings.'
      : 'Drawn from LiDAR ground and trees, with OpenStreetMap roads and houses.';
    if (this.layers.background === 'skimap' && skimap) {
      if (renderer.skimapError) text = 'The ski map image could not be loaded, so the winter map is shown.';
      else if (!renderer.skimapReady) text = 'Loading ski map image…';
      else {
        text = [skimap.note, skimap.attribution && `Ski map: ${skimap.attribution}`].filter(Boolean).join(' ');
        text ||= 'Ski map image loaded.';
      }
    }
    this.skimapStatus.textContent = text;
  }

  // ---- map interaction ----

  private handleMapClick(point: Vec2, feature: HillFeature | null): void {
    if (this.pickTarget) {
      this.applyPick(point);
      return;
    }
    this.mapTooltip.hidden = true;
    this.selectFeature(feature);
  }

  private handleMapHover(feature: HillFeature | null, clientX: number, clientY: number): void {
    if (!feature || this.pickTarget) {
      this.setHover(null);
      this.mapTooltip.hidden = true;
      return;
    }
    this.setHover(feature.id);
    const sub =
      feature.kind === 'run'
        ? `${difficultyStyle(feature.difficulty).label} · ${formatDistance(feature.lengthM)} · ${Math.round(feature.dropM)} m drop`
        : `${aerialwayLabel(feature.aerialway)} · ${formatDistance(feature.lengthM)} · ${Math.round(feature.riseM)} m rise`;
    this.mapTooltip.innerHTML = `<strong>${escapeHtml(feature.displayName)}</strong><span>${escapeHtml(sub)}</span>`;
    this.mapTooltip.hidden = false;
    const rect = this.mapStage.getBoundingClientRect();
    const tooltipWidth = this.mapTooltip.offsetWidth;
    let x = clientX - rect.left;
    const y = clientY - rect.top - 12;
    x = Math.max(tooltipWidth / 2 + 8, Math.min(rect.width - tooltipWidth / 2 - 8, x));
    this.mapTooltip.style.left = `${x}px`;
    this.mapTooltip.style.top = `${Math.max(70, y)}px`;
  }

  private setHover(id: string | null): void {
    if (this.hoveredId === id) return;
    this.hoveredId = id;
    this.mapView.setHighlight(id);
    for (const list of [this.runsList, this.liftsList]) {
      list.querySelectorAll<HTMLElement>('.feature-item').forEach((item) => {
        item.classList.toggle('is-hovered', id !== null && item.dataset.featureId === id);
      });
    }
  }

  private findFeature(id: string | null): HillFeature | null {
    if (!id) return null;
    return this.hill.runs.find((r) => r.id === id) ?? this.hill.lifts.find((l) => l.id === id) ?? null;
  }

  private togglePick(target: PickTarget): void {
    this.setPick(this.pickTarget === target ? null : target);
  }

  private setPick(target: PickTarget | null): void {
    this.pickTarget = target;
    this.mapStage.classList.toggle('is-picking', target !== null);
    this.root.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((button) => {
      const active = target !== null && button.dataset.pick === target;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    this.pickBanner.hidden = target === null;
    if (target) {
      this.pickBannerText.textContent = `Click the map to set the ${target === 'start' ? 'start' : 'finish'} point`;
      this.mapTooltip.hidden = true;
      this.setHover(null);
    }
  }

  private applyPick(point: Vec2): void {
    const target = this.pickTarget;
    if (!target) return;
    const clamped = this.hill.terrain.clampToExtent(point, 2);
    if (target === 'start') {
      this.startPoint = clamped;
      this.startLabel = 'Picked start';
      this.startSelect.value = CUSTOM_SELECT_VALUE;
    } else {
      this.endPoint = clamped;
      this.endLabel = 'Picked finish';
      this.endSelect.value = CUSTOM_SELECT_VALUE;
    }
    this.setPick(null);
    this.syncMarkers();
    this.computeRoute();
  }

  private applySelect(which: 'start' | 'end'): void {
    const select = which === 'start' ? this.startSelect : this.endSelect;
    const poi = this.pois.find((p) => p.id === select.value);
    if (!poi) return;
    if (which === 'start') {
      this.startPoint = { ...poi.point };
      this.startLabel = poi.label;
    } else {
      this.endPoint = { ...poi.point };
      this.endLabel = poi.label;
    }
    this.setPick(null);
    this.syncMarkers();
    this.computeRoute();
  }

  private swapEndpoints(): void {
    const point = this.startPoint;
    this.startPoint = this.endPoint;
    this.endPoint = point;
    const label = this.startLabel;
    this.startLabel = this.endLabel;
    this.endLabel = label;
    const value = this.startSelect.value;
    this.startSelect.value = this.endSelect.value;
    this.endSelect.value = value;
    this.setPick(null);
    this.syncMarkers();
    this.computeRoute();
  }

  private syncMarkers(): void {
    this.mapView.setMarkers({ start: this.startPoint, end: this.endPoint });
  }

  // ---- routing ----

  private computeRoute(): void {
    if (Math.hypot(this.endPoint.x - this.startPoint.x, this.endPoint.z - this.startPoint.z) < 1.5) {
      this.applyRoute(null, 'Start and finish are at the same spot — choose two different points.');
      return;
    }
    const route = this.router.findRoute(this.startPoint, this.endPoint);
    if (!route) {
      this.applyRoute(null, 'No mapped connection in this direction. Check local access and posted closures.');
      return;
    }
    this.applyRoute(route, null);
  }

  private clearRoute(): void {
    this.applyRoute(null, 'Route cleared. Adjust the start or finish and find a route again.');
  }

  private applyRoute(route: SkiRoute | null, emptyMessage: string | null): void {
    this.route = route;
    this.mapView.setRoute(route);
    if (!route) {
      this.routeResult.hidden = true;
      this.routeResult.innerHTML = '';
      this.routeEmpty.hidden = false;
      this.routeEmpty.textContent = emptyMessage ?? DEFAULT_ROUTE_EMPTY;
      return;
    }
    this.routeEmpty.hidden = true;
    this.routeResult.innerHTML = this.routeHtml(route);
    this.routeResult.hidden = false;
    requestAnimationFrame(() => this.drawProfile());
  }

  private routeHtml(route: SkiRoute): string {
    const liftTop = this.pois.find((p) => p.id === this.endSelect.value && p.group === 'Lifts' && p.id.endsWith(':top'));
    const noReturn = liftTop && !this.router.findRoute(liftTop.point, this.pois[1].point);
    const steps =
      route.steps.length > 0
        ? route.steps.map((step) => this.stepHtml(step)).join('')
        : '<li class="route-step-empty">No trail steps needed — you are already there.</li>';
    return `
      <div class="route-summary">
        <div class="route-summary-head">
          <span class="route-label">${escapeHtml(this.startLabel)} → ${escapeHtml(this.endLabel)}</span>
          <span class="route-time">${formatTime(route.timeS)}</span>
        </div>
        <div class="route-metrics">
          <div><span>Distance</span><strong>${formatDistance(route.lengthM)}</strong></div>
          <div><span>Descent</span><strong>${formatMeters(route.descentM)}</strong></div>
          <div><span>Ascent</span><strong>${formatMeters(route.ascentM)}</strong></div>
        </div>
      </div>
      <div class="route-profile-wrap">
        <canvas class="route-profile" role="img" aria-label="Elevation profile of the planned route"></canvas>
      </div>
      ${noReturn ? '<p class="hint">No mapped return to base from this lift. Check with the resort before going up.</p>' : ''}
      ${route.steps.some((s) => s.kind === 'hike') ? '<p class="hint">Includes travel on foot. Check access and closures at the hill.</p>' : ''}
      <ol class="route-steps">${steps}</ol>
      <button type="button" class="btn btn-primary btn-block" data-action="ride-route">Ride this route in 3D</button>
      <button type="button" class="btn btn-ghost btn-block" data-action="watch-route">Watch this route</button>
    `;
  }

  private stepHtml(step: RouteStep): string {
    let icon = '→';
    let color = '#0e7490';
    if (step.kind === 'run') {
      const style = difficultyStyle(step.difficulty);
      icon = style.symbol;
      color = style.color;
    } else if (step.kind === 'lift') {
      icon = '▲';
      color = LIFT_COLOR;
    }
    const inner = `
      <span class="step-icon" style="--step-color:${color}" aria-hidden="true">${icon}</span>
      <span class="step-body">
        <span class="step-name">${escapeHtml(step.name)}</span>
        <span class="step-detail">${escapeHtml(step.detail || step.instruction)}</span>
      </span>
      <span class="step-time">${formatTime(step.timeS)}</span>
    `;
    if (step.featureId && step.kind !== 'hike') {
      return `<li class="route-step"><button type="button" class="route-step-btn" data-feature-id="${escapeHtml(step.featureId)}" title="Show ${escapeHtml(step.name)} on the map">${inner}</button></li>`;
    }
    return `<li class="route-step"><div class="route-step-btn is-static">${inner}</div></li>`;
  }

  private drawProfile(): void {
    const route = this.route;
    const canvas = this.routeResult.querySelector<HTMLCanvasElement>('.route-profile');
    if (!route || !canvas) return;
    const width = Math.max(120, Math.round(canvas.clientWidth || 300));
    const height = 92;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const profile = route.profile;
    if (profile.length < 2) return;

    let minE = Infinity;
    let maxE = -Infinity;
    let maxD = 0;
    for (const point of profile) {
      if (point.elevation < minE) minE = point.elevation;
      if (point.elevation > maxE) maxE = point.elevation;
      if (point.distanceM > maxD) maxD = point.distanceM;
    }
    if (maxE - minE < 1) maxE = minE + 1;
    maxD = Math.max(maxD, 1);

    const padL = 42;
    const padR = 12;
    const padT = 12;
    const padB = 20;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const xOf = (d: number) => padL + (d / maxD) * plotW;
    const yOf = (e: number) => padT + (1 - (e - minE) / (maxE - minE)) * plotH;

    ctx.strokeStyle = '#dbe6ef';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 2; i++) {
      const y = Math.round(padT + (plotH * i) / 2) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(width - padR, y);
      ctx.stroke();
    }

    const fill = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    fill.addColorStop(0, 'rgba(124, 58, 237, 0.26)');
    fill.addColorStop(1, 'rgba(124, 58, 237, 0.04)');
    const last = profile[profile.length - 1];
    ctx.beginPath();
    ctx.moveTo(xOf(profile[0].distanceM), yOf(profile[0].elevation));
    for (let i = 1; i < profile.length; i++) {
      ctx.lineTo(xOf(profile[i].distanceM), yOf(profile[i].elevation));
    }
    ctx.lineTo(xOf(last.distanceM), padT + plotH);
    ctx.lineTo(xOf(profile[0].distanceM), padT + plotH);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(xOf(profile[0].distanceM), yOf(profile[0].elevation));
    for (let i = 1; i < profile.length; i++) {
      ctx.lineTo(xOf(profile[i].distanceM), yOf(profile[i].elevation));
    }
    ctx.strokeStyle = ROUTE_COLOR;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.font = '600 9.5px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = '#6a8195';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(maxE)} m`, padL - 5, padT + 2);
    ctx.fillText(`${Math.round(minE)} m`, padL - 5, padT + plotH - 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('0', padL, height - 3);
    ctx.textAlign = 'right';
    ctx.fillText(formatDistance(maxD), width - padR, height - 3);
  }

  // ---- feature list & detail ----

  private renderLists(): void {
    const runs = [...this.pistes].sort(
      (a, b) => difficultyRank(a.difficulty) - difficultyRank(b.difficulty) || b.top.lengthM - a.top.lengthM,
    );
    this.runsList.innerHTML =
      runs.length === 0
        ? '<p class="hint">No runs are mapped for this hill.</p>'
        : runs.map(({ top, parts, difficulty }) => this.runItemHtml(top, parts.length, difficulty)).join('');

    const lifts = [...this.hill.lifts].sort((a, b) => b.lengthM - a.lengthM);
    this.liftsList.innerHTML =
      lifts.length === 0
        ? '<p class="hint">No lifts are mapped for this hill.</p>'
        : lifts.map((lift) => this.liftItemHtml(lift)).join('');
  }

  private runItemHtml(run: RunInfo, count: number, difficulty: string): string {
    const style = difficultyStyle(difficulty);
    return `
      <button type="button" class="feature-item" data-feature-id="${escapeHtml(run.id)}" data-kind="run">
        <span class="feature-symbol" style="color:${style.color}" aria-hidden="true">${style.symbol}</span>
        <span class="feature-main">
          <span class="feature-name">${escapeHtml(run.displayName)}</span>
          <span class="feature-sub">${escapeHtml(style.label)} · ${count > 1 ? `${count} sections` : formatDistance(run.lengthM)}</span>
        </span>
        <span class="feature-meta">${count > 1 ? 'Top section' : Math.round(run.dropM) + ' m ↓'}</span>
      </button>`;
  }

  private liftItemHtml(lift: HillFeature & { kind: 'lift' }): string {
    return `
      <button type="button" class="feature-item" data-feature-id="${escapeHtml(lift.id)}" data-kind="lift">
        <span class="feature-symbol feature-symbol-lift" aria-hidden="true">▲</span>
        <span class="feature-main">
          <span class="feature-name">${escapeHtml(lift.displayName)}</span>
          <span class="feature-sub">${escapeHtml(lift.aerialwayLabel)} · ${formatDistance(lift.lengthM)}</span>
        </span>
        <span class="feature-meta">${Math.round(lift.riseM)} m ↑</span>
      </button>`;
  }

  private selectFeature(feature: HillFeature | null): void {
    this.selectedFeature = feature;
    const id = feature?.id ?? null;
    this.mapView.setSelected(id);
    for (const list of [this.runsList, this.liftsList]) {
      list.querySelectorAll<HTMLElement>('.feature-item').forEach((item) => {
        item.classList.toggle('is-selected', id !== null && item.dataset.featureId === id);
      });
    }
    this.renderDetail();
    if (feature) this.detailCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private renderDetail(): void {
    const feature = this.selectedFeature;
    if (!feature) {
      this.detailCard.hidden = true;
      this.detailCard.innerHTML = '';
      return;
    }

    let html = '';
    if (feature.kind === 'run') {
      const style = difficultyStyle(feature.difficulty);
      const note = feature.name
        ? `Named piste${feature.osmWayId ? ` · OpenStreetMap way ${feature.osmWayId}` : ''}`
        : `Unnamed piste from OpenStreetMap${feature.osmWayId ? ` · way ${feature.osmWayId}` : ''}`;
      html = `
        <div class="detail-head">
          <span class="badge" style="--badge:${style.color}">${style.symbol} ${escapeHtml(style.label)}</span>
          <button type="button" class="icon-btn icon-btn-xs" data-action="close-detail" aria-label="Close run details" title="Close">✕</button>
        </div>
        <h3 class="detail-title">${escapeHtml(feature.displayName)}</h3>
        <dl class="detail-stats">
          <div><dt>Length</dt><dd>${formatDistance(feature.lengthM)}</dd></div>
          <div><dt>Vertical drop</dt><dd>${formatMeters(feature.dropM, 1)}</dd></div>
          <div><dt>Top</dt><dd>${formatMeters(feature.startElevation)}</dd></div>
          <div><dt>Bottom</dt><dd>${formatMeters(feature.endElevation)}</dd></div>
        </dl>
        <div class="detail-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="ride-run">Ride this run in 3D</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="watch-run">Watch this run</button>
        </div>
        <p class="detail-note">${escapeHtml(note)}</p>`;
    } else {
      html = `
        <div class="detail-head">
          <span class="badge" style="--badge:${LIFT_COLOR}">▲ ${escapeHtml(feature.aerialwayLabel)}</span>
          <button type="button" class="icon-btn icon-btn-xs" data-action="close-detail" aria-label="Close lift details" title="Close">✕</button>
        </div>
        <h3 class="detail-title">${escapeHtml(feature.displayName)}</h3>
        <dl class="detail-stats">
          <div><dt>Length</dt><dd>${formatDistance(feature.lengthM)}</dd></div>
          <div><dt>Vertical rise</dt><dd>${formatMeters(feature.riseM, 1)}</dd></div>
          <div><dt>Base</dt><dd>${formatMeters(feature.startElevation)}</dd></div>
          <div><dt>Top</dt><dd>${formatMeters(feature.endElevation)}</dd></div>
        </dl>
        <p class="detail-note">${escapeHtml(feature.name ? 'Named lift' : 'Unnamed lift')} from OpenStreetMap${feature.osmWayId ? ` · way ${feature.osmWayId}` : ''}</p>`;
    }
    this.detailCard.innerHTML = html;
    this.detailCard.hidden = false;
  }

  // ---- ride mode ----

  private requestRide(options: RideStartOptions): void {
    if (this.mode === 'ride' && this.rideView) {
      this.rideView.start(options);
      return;
    }
    this.pendingRide = options;
    this.setMode('ride');
  }

  private setMode(mode: Mode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    const isRide = mode === 'ride';
    this.workspace.classList.toggle('is-ride', isRide);
    this.panelMap.hidden = isRide;
    this.panelRide.hidden = !isRide;
    this.modeTabs.forEach((tab) => {
      const active = tab.dataset.mode === mode;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });

    if (isRide) {
      if (!this.rideView) {
        try {
          this.rideView = new RideView(this.rideMount, this.hill, {
            onOpenMap: () => this.setMode('map'),
          }, { music: this.music });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.rideMount.innerHTML = `
            <div class="boot">
              <div class="boot-card boot-error">
                <h1>3D ride unavailable</h1>
                <p>${escapeHtml(message)}</p>
                <button type="button" class="btn btn-primary" data-action="back-to-map">Back to trail map</button>
              </div>
            </div>`;
          this.pendingRide = null;
          return;
        }
      }
      this.rideView.setActive(true);
      const options = this.pendingRide ?? {};
      this.pendingRide = null;
      this.rideView.start(options);
    } else {
      this.rideView?.setActive(false);
      this.pendingRide = null;
      requestAnimationFrame(() => {
        if (this.route) this.drawProfile();
      });
    }
  }
}
