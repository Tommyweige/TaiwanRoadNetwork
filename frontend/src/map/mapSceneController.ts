import type { Layer } from "@deck.gl/core";
import type { FeatureCollection } from "geojson";
import { PaintPacer } from "../animation/paintPacer";
import type { Player } from "../animation/player";
import { UI_UPDATE_MS } from "../animation/uiThrottle";
import type { Friend } from "../components/friends";
import type { ColorScheme } from "../theme";
import type { MetroRoute, SolveOk } from "../types/api";
import { BASE_GROUPS, layerVisibility, type BaseLayerChoice } from "./baseLayers";
import type { Bounds } from "./camera";
import { FrameWatch, LOW_TIER_SLOW_FRAME_MS, SLOW_FRAME_MS, lowGraphics, type SlowFrames } from "./graphicsTier";
import type { SceneInput } from "./layers";
import {
  METRO_LAYER_ID,
  METRO_STATION_LAYER_ID,
  METRO_STATION_SOURCE_ID,
  METRO_SOURCE_ID,
  metroBeforeId,
  metroGeoJSON,
  metroLayerSpec,
  metroStationGeoJSON,
  metroStationLayerSpec,
} from "./metro";
import { motionDuration } from "./motion";
import type { PreparedRun } from "./prepare";
import { shouldAnnounceRouteDraw } from "./routeDraw";
import { meetingTitle, type LonLat, type RouteLabel } from "./routeGeometry";
import { SPREAD_MS } from "./searchMotion";
import { baseStyleUrl } from "./style";
import { TimeSlicePacer, type SlicedRun } from "./timeSlice";

/**
 * Search repaint interval while playing, before any back-off: about 30 fps on phones and desktops.
 * Phone runs are prepared lighter; a desktop that cannot keep up backs off towards UI_UPDATE_MS.
 */
const LAYER_FRAME_MS = 1000 / 30 - 2;
const REVEAL_MS = 1500;
/** Exploration trees fade to settled opacity after results. */
const EXPLORE_FADE_MS = 400;

/** Label expression: the local (Chinese) name only, Latin name as a fallback. */
const LOCAL_NAME = ["coalesce", ["get", "name"], ["get", "name:latin"]];

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

export interface SceneFitPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface SceneRun {
  result: SolveOk;
  prepared: PreparedRun;
  player: Player;
  endLabel?: string;
  animated?: boolean;
  keepResultVisible?: boolean;
  timeSliced?: boolean;
}

export interface ScenePointLabel {
  text: string;
  href: string;
  lon: number;
  lat: number;
}

export interface SceneMapLayer {
  id: string;
  type: string;
  layout?: Record<string, unknown>;
}

/** Minimal MapLibre-compatible surface required by MapSceneController. */
export interface SceneMap {
  getStyle(): { layers?: SceneMapLayer[] } | undefined;
  setStyle?(style: string, options?: { diff?: boolean }): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
  setPaintProperty?(id: string, name: string, value: unknown): unknown;
  getSource(id: string): { type: string; setData(data: FeatureCollection): unknown } | undefined;
  addSource(id: string, source: { type: "geojson"; data: FeatureCollection }): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  getLayer?(id: string): unknown;
  getBounds(): { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number };
  project(point: [number, number]): { x: number; y: number };
  fitBounds(
    bounds: [[number, number], [number, number]],
    options: { padding: SceneFitPadding; maxZoom?: number; duration?: number },
  ): unknown;
  on(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
}

export interface SceneOverlay {
  setProps(props: { layers: Layer[] }): unknown;
}

export interface SceneDeck {
  buildLayers(input: SceneInput): Layer[];
  visibleLabels(
    project: (p: LonLat) => [number, number],
    result: SolveOk,
    pinTitle: string,
    revealed: boolean,
    routes: RouteLabel[],
  ): Set<string>;
  cachedRouteLabels(result: SolveOk): RouteLabel[];
  warmupLayers(lite: boolean): Layer[];
  spreadLayers(markers: Friend[], elapsedMs: number, view: Bounds, scheme?: ColorScheme): Layer[];
}

export interface SceneTarget {
  map: SceneMap;
  overlay?: SceneOverlay | null;
  deck?: SceneDeck | null;
}

export interface MapSceneState {
  run: SceneRun | null;
  themedPrepared: PreparedRun | null;
  slicedRun: SlicedRun | null;
  labelResult?: SolveOk;
  pointLabel: ScenePointLabel | null;
  ownFriendId: string | null;
  highlightedFriendId: string | null;
  fitPadding: SceneFitPadding;
  markers: Friend[];
  scheme: ColorScheme;
  choice: BaseLayerChoice;
  metroRoutes: MetroRoute[];
  searching: boolean;
}

export type MapScenePatch = Partial<MapSceneState> & {
  overlay?: SceneOverlay | null;
  deck?: SceneDeck | null;
};

export interface MapSceneCallbacks {
  onDrawingRoutes?: (drawing: boolean) => void;
  onSlowFrames?: (kind: SlowFrames) => void;
  onFrameRoutes?: (result: SolveOk) => void;
  /** Synchronous read of the latest committed run so stale rAF callbacks bail before effect cleanup. */
  getCurrentRun?: () => SceneRun | null;
}

export interface SceneEnv {
  now(): number;
  requestAnimationFrame(cb: FrameRequestCallback): number;
  cancelAnimationFrame(id: number): void;
  setTimeout(cb: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(id: ReturnType<typeof setTimeout>): void;
  requestIdleCallback?(cb: () => void, opts?: { timeout: number }): number;
  cancelIdleCallback?(id: number): void;
  isHidden(): boolean;
  isLowGraphics(): boolean;
  motionDuration(ms: number): number;
  addVisibilityListener(onShow: () => void): () => void;
}

function defaultSceneEnv(): SceneEnv {
  const win = typeof window !== "undefined" ? (window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  }) : undefined;
  return {
    now: () => performance.now(),
    requestAnimationFrame: (cb) => requestAnimationFrame(cb),
    cancelAnimationFrame: (id) => cancelAnimationFrame(id),
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (id) => clearTimeout(id),
    requestIdleCallback: win?.requestIdleCallback ? (cb, opts) => win.requestIdleCallback!(cb, opts) : undefined,
    cancelIdleCallback: win?.cancelIdleCallback ? (id) => win.cancelIdleCallback!(id) : undefined,
    isHidden: () => (typeof document !== "undefined" ? document.visibilityState === "hidden" : false),
    isLowGraphics: () => lowGraphics(),
    motionDuration,
    addVisibilityListener: (onShow) => {
      document.addEventListener("visibilitychange", onShow);
      window.addEventListener("pageshow", onShow);
      return () => {
        document.removeEventListener("visibilitychange", onShow);
        window.removeEventListener("pageshow", onShow);
      };
    },
  };
}

/** Show local names on every text label of the freshly loaded style, keeping highway route shields intact. */
function applyLocalNames(map: SceneMap): void {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.type === "symbol" && layer.layout?.["text-field"] !== undefined && !layer.id.includes("shield")) {
      map.setLayoutProperty(layer.id, "text-field", LOCAL_NAME);
    }
  }
}

/** Lift Taiwan landmass vs ocean separation cleanly while keeping dark-mode roads quiet behind routes. */
function applyMapMood(map: SceneMap, scheme: ColorScheme): void {
  const layers = map.getStyle()?.layers;
  if (!layers) return;
  for (const layer of layers) {
    if (layer.type === "background") {
      map.setPaintProperty?.(layer.id, "background-color", scheme === "dark" ? "#22262b" : "#f4f3ef");
    } else if (layer.id === "water" && layer.type === "fill") {
      map.setPaintProperty?.(layer.id, "fill-color", scheme === "dark" ? "#0f1318" : "#cddde6");
    } else if (scheme === "dark" && layer.id.startsWith("aeroway_")) {
      if (layer.type === "line") map.setPaintProperty?.(layer.id, "line-color", "#2d333b");
      else if (layer.type === "fill") map.setPaintProperty?.(layer.id, "fill-color", "#2a3038");
    } else if (scheme === "dark" && layer.type === "line" && layer.id.startsWith("waterway")) {
      map.setPaintProperty?.(layer.id, "line-color", "#141a21");
    } else if (
      scheme === "light" &&
      layer.type === "fill" &&
      (layer.id === "park" || layer.id.startsWith("landcover_") || layer.id.startsWith("landuse_"))
    ) {
      map.setPaintProperty?.(layer.id, "fill-color", "#e1ebdc");
    } else if (scheme === "dark" && layer.type === "line") {
      if (layer.id === "highway_motorway_inner" || layer.id === "highway_major_inner") {
        map.setPaintProperty?.(layer.id, "line-color", "#292e36");
      } else if (layer.id === "highway_motorway_casing" || layer.id === "highway_major_casing") {
        map.setPaintProperty?.(layer.id, "line-color", "rgba(96, 104, 114, 0.5)");
      } else if (layer.id === "highway_motorway_subtle" || layer.id === "highway_major_subtle") {
        map.setPaintProperty?.(layer.id, "line-color", "rgba(84, 92, 102, 0.48)");
      } else if (layer.id === "highway_minor") {
        map.setPaintProperty?.(layer.id, "line-color", "#2b3038");
      }
    } else if (
      scheme === "dark" &&
      layer.type === "symbol" &&
      (layer.id.startsWith("label_city") || layer.id.startsWith("place_city"))
    ) {
      map.setPaintProperty?.(layer.id, "text-color", "#d8dde3");
      map.setPaintProperty?.(layer.id, "text-halo-color", "rgba(15, 19, 24, 0.92)");
    } else if (
      scheme === "light" &&
      layer.type === "symbol" &&
      (layer.id.startsWith("label_city") || layer.id.startsWith("place_city"))
    ) {
      map.setPaintProperty?.(layer.id, "text-color", "#2c3138");
      map.setPaintProperty?.(layer.id, "text-halo-color", "rgba(255, 255, 255, 0.92)");
      map.setPaintProperty?.(layer.id, "text-halo-width", 1.8);
    }
  }
}

function sameChoice(a: BaseLayerChoice | null, b: BaseLayerChoice): boolean {
  if (a === null) return false;
  if (a.metroStationNames !== b.metroStationNames) return false;
  for (const { key } of BASE_GROUPS) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function applyChoice(map: SceneMap, choice: BaseLayerChoice): void {
  const ids = (map.getStyle()?.layers ?? []).map((l) => l.id);
  for (const [id, v] of Object.entries(layerVisibility(ids, choice))) {
    map.setLayoutProperty(id, "visibility", v);
  }
}

/** Add a GeoJSON source once, then refresh its data. Visibility of an existing layer is applyChoice's job. */
function upsertGeoJSON(
  map: SceneMap,
  sourceId: string,
  data: FeatureCollection,
  addLayer: () => void,
): void {
  const source = map.getSource(sourceId);
  if (source?.type === "geojson") {
    source.setData(data);
    return;
  }
  if (data.features.length === 0) return;
  map.addSource(sourceId, { type: "geojson", data });
  addLayer();
}

const metroLineCache = new WeakMap<MetroRoute[], FeatureCollection>();
const metroStationCache = new WeakMap<MetroRoute[], FeatureCollection>();

function cachedMetroLines(routes: MetroRoute[]): FeatureCollection {
  let data = metroLineCache.get(routes);
  if (!data) {
    data = metroGeoJSON(routes);
    metroLineCache.set(routes, data);
  }
  return data;
}

function cachedMetroStations(routes: MetroRoute[]): FeatureCollection {
  let data = metroStationCache.get(routes);
  if (!data) {
    data = metroStationGeoJSON(routes);
    metroStationCache.set(routes, data);
  }
  return data;
}

/** Add or refresh the 捷運 lines and their station names. */
function syncMetro(
  map: SceneMap,
  choice: BaseLayerChoice,
  routes: MetroRoute[],
  scheme: ColorScheme,
  hasActiveRoutes: boolean,
): void {
  const lineVisibility = choice.metro ? "visible" : "none";
  const nameVisibility = choice.metro && choice.metroStationNames ? "visible" : "none";
  upsertGeoJSON(map, METRO_SOURCE_ID, cachedMetroLines(routes), () => {
    map.addLayer(metroLayerSpec(lineVisibility, hasActiveRoutes), metroBeforeId(map.getStyle()?.layers ?? []));
  });
  upsertGeoJSON(map, METRO_STATION_SOURCE_ID, cachedMetroStations(routes), () => {
    map.addLayer(metroStationLayerSpec(nameVisibility, scheme, hasActiveRoutes));
  });
}

function setMetroVisibility(map: SceneMap, choice: BaseLayerChoice): void {
  if (map.getLayer?.(METRO_LAYER_ID)) {
    map.setLayoutProperty(METRO_LAYER_ID, "visibility", choice.metro ? "visible" : "none");
  }
  if (map.getLayer?.(METRO_STATION_LAYER_ID)) {
    map.setLayoutProperty(
      METRO_STATION_LAYER_ID,
      "visibility",
      choice.metro && choice.metroStationNames ? "visible" : "none",
    );
  }
}

interface ActiveRunSession {
  run: SceneRun;
  overlay: SceneOverlay;
  deck: SceneDeck;
  draw: () => void;
  dispose: () => void;
}

/**
 * Owns imperative MapLibre + deck.gl scene lifecycle (style mood, base layer choice, metro sync,
 * shader warmup, searching spread ring, reveal, exploreFade, paint/time-slice pacing, and frame watch).
 */
export class MapSceneController {
  private map: SceneMap | null = null;
  private overlay: SceneOverlay | null = null;
  private deck: SceneDeck | null = null;
  private state: MapSceneState | null = null;
  private styleReady = false;
  private appliedScheme: ColorScheme | null = null;
  private appliedChoice: BaseLayerChoice | null = null;
  private warmed = false;
  private runSession: ActiveRunSession | null = null;
  private stopWarmup: (() => void) | null = null;
  private stopSpread: (() => void) | null = null;
  private styleLoadHandler: (() => void) | null = null;

  constructor(
    private readonly callbacks: MapSceneCallbacks = {},
    private readonly env: SceneEnv = defaultSceneEnv(),
  ) {}

  attach(target: SceneTarget, initialState: MapSceneState): void {
    this.dispose();
    this.map = target.map;
    this.overlay = target.overlay ?? null;
    this.deck = target.deck ?? null;
    this.state = { ...initialState };
    this.appliedScheme = initialState.scheme;
    this.styleReady = false;

    const onStyleLoad = () => {
      if (!this.map || !this.state || !this.appliedScheme) return;
      this.styleReady = true;
      applyLocalNames(this.map);
      applyMapMood(this.map, this.appliedScheme);
      applyChoice(this.map, this.state.choice);
      this.appliedChoice = { ...this.state.choice };
      syncMetro(this.map, this.state.choice, this.state.metroRoutes, this.state.scheme, this.state.run !== null);
    };
    this.styleLoadHandler = onStyleLoad;
    this.map.on("style.load", onStyleLoad);

    this.reconcileDeck();
  }

  update(patch: MapScenePatch): void {
    if (!this.map || !this.state) return;
    const prev = this.state;
    const prevOverlay = this.overlay;
    const prevDeck = this.deck;

    const { overlay, deck, ...statePatch } = patch;
    if (overlay !== undefined) this.overlay = overlay;
    if (deck !== undefined) this.deck = deck;
    this.state = { ...prev, ...statePatch };
    const next = this.state;

    // Live basemap scheme change.
    if (this.appliedScheme !== next.scheme) {
      this.appliedScheme = next.scheme;
      this.appliedChoice = null;
      this.styleReady = false;
      this.map.setStyle?.(baseStyleUrl(next.scheme), { diff: false });
    } else if (this.styleReady) {
      const choiceChanged = !sameChoice(this.appliedChoice, next.choice);
      if (statePatch.choice !== undefined && choiceChanged) {
        applyChoice(this.map, next.choice);
        this.appliedChoice = { ...next.choice };
        syncMetro(this.map, next.choice, next.metroRoutes, next.scheme, next.run !== null);
      }
      if (statePatch.metroRoutes !== undefined && statePatch.metroRoutes !== prev.metroRoutes) {
        syncMetro(this.map, next.choice, next.metroRoutes, next.scheme, next.run !== null);
      }
      if (statePatch.run !== undefined && statePatch.run !== prev.run) {
        if (!sameChoice(this.appliedChoice, next.choice)) {
          applyChoice(this.map, next.choice);
          this.appliedChoice = { ...next.choice };
        }
        setMetroVisibility(this.map, next.choice);
        const active = next.run !== null;
        if (this.map.getLayer?.(METRO_LAYER_ID)) {
          this.map.setPaintProperty?.(METRO_LAYER_ID, "line-opacity", active ? 0.3 : 0.5);
        }
        if (this.map.getLayer?.(METRO_STATION_LAYER_ID)) {
          this.map.setPaintProperty?.(METRO_STATION_LAYER_ID, "text-opacity", active ? 0.78 : 0.95);
        }
      }
    }

    const deckIdentityChanged =
      next.run !== prev.run || this.overlay !== prevOverlay || this.deck !== prevDeck;
    const searchChanged = next.searching !== prev.searching;
    const redrawPropChanged =
      next.labelResult !== prev.labelResult ||
      next.scheme !== prev.scheme ||
      next.themedPrepared !== prev.themedPrepared ||
      next.ownFriendId !== prev.ownFriendId ||
      next.highlightedFriendId !== prev.highlightedFriendId ||
      next.pointLabel !== prev.pointLabel;

    if (deckIdentityChanged || searchChanged) {
      this.reconcileDeck();
    } else if (redrawPropChanged) {
      this.runSession?.draw();
    }
  }

  dispose(): void {
    this.stopWarmup?.();
    this.stopWarmup = null;
    this.stopSpread?.();
    this.stopSpread = null;
    this.runSession?.dispose();
    this.runSession = null;
    if (this.map && this.styleLoadHandler) {
      this.map.off("style.load", this.styleLoadHandler);
    }
    this.styleLoadHandler = null;
    this.map = null;
    this.overlay = null;
    this.deck = null;
    this.state = null;
    this.styleReady = false;
    this.appliedScheme = null;
    this.appliedChoice = null;
    this.warmed = false;
  }

  private reconcileDeck(): void {
    const map = this.map;
    const overlay = this.overlay;
    const deck = this.deck;
    const state = this.state;
    if (!map || !state) return;

    const { run, searching } = state;

    // Tear down any run session whose run, overlay, or deck changed.
    if (
      this.runSession &&
      (this.runSession.run !== run || this.runSession.overlay !== overlay || this.runSession.deck !== deck)
    ) {
      this.runSession.dispose();
      this.runSession = null;
    }

    if (!overlay || !deck) {
      this.stopWarmup?.();
      this.stopWarmup = null;
      this.stopSpread?.();
      this.stopSpread = null;
      return;
    }

    if (run) {
      this.stopWarmup?.();
      this.stopWarmup = null;
      this.stopSpread?.();
      this.stopSpread = null;
      if (!this.runSession) {
        this.runSession = this.startRunSession(map, overlay, deck, run);
      }
      return;
    }

    // No active run.
    if (searching) {
      this.stopWarmup?.();
      this.stopWarmup = null;
      if (!this.stopSpread) {
        this.stopSpread = this.startSpread(map, overlay, deck);
      }
      return;
    }

    // Idle: stop spread and clear overlay, then warm up shaders if not yet done.
    if (this.stopSpread) {
      this.stopSpread();
      this.stopSpread = null;
    } else {
      overlay.setProps({ layers: [] });
    }
    if (!this.stopWarmup && !this.warmed && !this.env.isLowGraphics()) {
      this.stopWarmup = this.startWarmup(overlay, deck);
    }
  }

  private startWarmup(overlay: SceneOverlay, deck: SceneDeck): () => void {
    const layers = deck.warmupLayers(true);
    let idx = 0;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let idle: number | null = null;
    const schedule = (fn: () => void) => {
      // No forced timeout so WebGL shader compilation never stalls early user taps.
      if (this.env.requestIdleCallback) idle = this.env.requestIdleCallback(fn);
      else timer = this.env.setTimeout(fn, 250);
    };
    const step = () => {
      if (cancelled || !this.state || this.state.run) return;
      if (idx >= layers.length) {
        this.warmed = true;
        this.stopWarmup = null;
        overlay.setProps({ layers: [] });
        return;
      }
      overlay.setProps({ layers: [layers[idx++]!] });
      schedule(step);
    };
    timer = this.env.setTimeout(() => schedule(step), 600);
    return () => {
      cancelled = true;
      if (timer !== null) this.env.clearTimeout(timer);
      if (idle !== null && this.env.cancelIdleCallback) this.env.cancelIdleCallback(idle);
    };
  }

  private startSpread(map: SceneMap, overlay: SceneOverlay, deck: SceneDeck): () => void {
    if (this.env.isLowGraphics()) {
      overlay.setProps({ layers: [] });
      return () => {};
    }
    const paint = (elapsedMs: number) => {
      if (!this.state) return;
      const bounds = map.getBounds();
      overlay.setProps({
        layers: deck.spreadLayers(
          this.state.markers,
          elapsedMs,
          [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
          this.state.scheme,
        ),
      });
    };
    if (this.env.motionDuration(SPREAD_MS) <= 0) {
      paint(SPREAD_MS);
      return () => {
        overlay.setProps({ layers: [] });
      };
    }
    const started = this.env.now();
    const spreadPacer = new PaintPacer(LAYER_FRAME_MS, UI_UPDATE_MS);
    let frame = this.env.requestAnimationFrame(function tick(this: MapSceneController, now: number) {
      if (!this.env.isHidden() && spreadPacer.frame(now)) paint(now - started);
      frame = this.env.requestAnimationFrame(tick.bind(this));
    }.bind(this));
    return () => {
      this.env.cancelAnimationFrame(frame);
      overlay.setProps({ layers: [] });
    };
  }

  private startRunSession(map: SceneMap, overlay: SceneOverlay, deck: SceneDeck, run: SceneRun): ActiveRunSession {
    let disposed = false;
    const isStale = () => {
      if (disposed || !this.state) return true;
      const latest = this.callbacks.getCurrentRun ? this.callbacks.getCurrentRun() : this.state.run;
      return latest !== run;
    };
    const { player, prepared, result } = run;
    const projectToScreen = (p: LonLat): [number, number] => {
      const q = map.project(p);
      return q ? [q.x, q.y] : [0, 0];
    };

    // Route draw-on progress: runs 0 -> 1 once the player finishes, back to 0 when it leaves finished.
    // When keepResultVisible is set (manual replay, FrameWatch bailout, reload), keep reveal at 1.
    let reveal = run.keepResultVisible ? 1 : 0;
    let revealStart: number | null = null;
    let exploreFade = 0;
    let exploreStart: number | null = null;
    let frame = 0;
    let exploreFrame = 0;
    let startFrame = 0;
    let moveFrame = 0;
    let routesFramed = false;
    let drawing = false;
    let wasPlaying = player.status === "playing";
    let slowFired = false;
    let lastLabelKey: string | null = null;

    const pacer = new PaintPacer(LAYER_FRAME_MS, UI_UPDATE_MS);
    const initialSliced = this.state?.slicedRun ?? null;
    const slicePacer = initialSliced ? new TimeSlicePacer(initialSliced.totalChunks) : null;
    const watch = new FrameWatch(run.timeSliced ? LOW_TIER_SLOW_FRAME_MS : SLOW_FRAME_MS);

    const watchFrame = (now: number): boolean => {
      if (run.animated === false || slowFired) return slowFired;
      const slow = watch.frame(now, this.env.isHidden());
      if (slow !== null) {
        slowFired = true;
        this.callbacks.onSlowFrames?.(slow);
      }
      return slowFired;
    };

    const removeVisibility = this.env.addVisibilityListener(() => watch.reset());

    const labelKeyNow = (): string => {
      const state = this.state!;
      const currentResult = state.labelResult ?? result;
      const pinTitle = state.pointLabel ? "" : (run.endLabel ?? meetingTitle(currentResult));
      const shown = deck.visibleLabels(
        projectToScreen,
        currentResult,
        pinTitle,
        true,
        deck.cachedRouteLabels(currentResult),
      );
      return [...shown].sort().join("|");
    };

    const paintLayers = (force = false) => {
      if (isStale()) return;
      const state = this.state!;
      const now = this.env.now();
      const playing = player.status === "playing";
      const justFinished = wasPlaying && player.status === "finished";
      wasPlaying = playing;
      if (playing || justFinished) {
        if (watchFrame(now)) return;
      }
      if (playing && !force && !pacer.frame(now)) return;
      if (force) pacer.painted(now);
      if (player.status === "finished") {
        exploreStart ??= now;
        const fadeMs = this.env.motionDuration(EXPLORE_FADE_MS);
        exploreFade = fadeMs <= 0 ? 1 : Math.min(1, (now - exploreStart) / fadeMs);
      } else {
        exploreFade = 0;
        exploreStart = null;
      }
      if (player.status === "finished" && reveal >= 1 && exploreFade >= 1) {
        lastLabelKey = labelKeyNow();
      } else {
        lastLabelKey = null;
      }
      const activeSliced = state.slicedRun;
      const activeChunks = slicePacer && activeSliced ? slicePacer.step(now) : undefined;
      overlay.setProps({
        layers: deck.buildLayers({
          run: state.themedPrepared ?? prepared,
          result: state.labelResult ?? result,
          stepOf: (id) => player.currentStep(id),
          finished: player.status === "finished",
          reveal,
          exploreFade,
          endLabel: state.pointLabel ? "" : run.endLabel,
          project: projectToScreen,
          scheme: state.scheme,
          showResult: player.status === "finished" || Boolean(run.keepResultVisible),
          ownFriendId: state.ownFriendId,
          highlightedFriendId: state.highlightedFriendId,
          ...(activeSliced && activeChunks !== undefined ? { sliced: { run: activeSliced, activeChunks } } : {}),
          hideSettledTrees: true,
          hideRoads: true,
        }),
      });
    };

    const onMove = () => {
      if (moveFrame) return;
      moveFrame = this.env.requestAnimationFrame(() => {
        moveFrame = 0;
        if (isStale()) return;
        if (player.status === "playing") return;
        if (player.status === "finished" && reveal >= 1 && exploreFade >= 1 && lastLabelKey !== null) {
          if (labelKeyNow() === lastLabelKey) return;
        }
        paintLayers(false);
      });
    };
    map.on("move", onMove);

    const announce = (next: boolean) => {
      if (drawing === next) return;
      drawing = next;
      this.callbacks.onDrawingRoutes?.(next);
    };

    const tick = (now: number) => {
      if (isStale()) return;
      watchFrame(now);
      revealStart ??= now;
      const ms = this.env.motionDuration(REVEAL_MS);
      reveal = ms <= 0 ? 1 : easeOutCubic(Math.min(1, (now - revealStart) / ms));
      announce(shouldAnnounceRouteDraw(true, reveal, ms));
      paintLayers(true);
      const fadeDone = this.env.motionDuration(EXPLORE_FADE_MS) <= 0 || exploreFade >= 1;
      frame = !isStale() && (reveal < 1 || !fadeDone) ? this.env.requestAnimationFrame(tick) : 0;
    };

    const cancelReveal = () => {
      if (frame) this.env.cancelAnimationFrame(frame);
      frame = 0;
      revealStart = null;
      reveal = run.keepResultVisible ? 1 : 0;
      exploreFade = 0;
      exploreStart = null;
      lastLabelKey = null;
      announce(false);
    };

    const fitTo = ([minLon, minLat, maxLon, maxLat]: [number, number, number, number], duration: number) => {
      const padding = this.state?.fitPadding ?? { top: 40, bottom: 40, left: 40, right: 40 };
      map.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        { padding, maxZoom: 14, duration: this.env.motionDuration(duration) },
      );
    };

    const runExploreFade = () => {
      if (isStale()) {
        exploreFrame = 0;
        return;
      }
      if (player.status !== "finished" || frame !== 0) {
        exploreFrame = 0;
        return;
      }
      paintLayers(true);
      const now = this.env.now();
      exploreStart ??= now;
      const fadeMs = this.env.motionDuration(EXPLORE_FADE_MS);
      const done = fadeMs <= 0 || now - exploreStart >= fadeMs;
      exploreFrame = !isStale() && !done ? this.env.requestAnimationFrame(runExploreFade) : 0;
    };

    const draw = () => {
      if (isStale()) return;
      const ms = run.keepResultVisible ? 0 : this.env.motionDuration(REVEAL_MS);
      if (player.status !== "finished") {
        cancelReveal();
      } else if (ms <= 0) {
        if (frame) this.env.cancelAnimationFrame(frame);
        frame = 0;
        const first = reveal === 0;
        reveal = 1;
        announce(false);
        if (first || (run.keepResultVisible && !routesFramed)) {
          routesFramed = true;
          this.callbacks.onFrameRoutes?.(result);
        }
      } else if (reveal < 1 && !frame) {
        announce(true);
        frame = this.env.requestAnimationFrame(tick);
        if (reveal === 0) this.callbacks.onFrameRoutes?.(result);
      }
      paintLayers(player.status === "finished" || player.status === "paused");
      if (player.status === "finished") {
        if (frame === 0 && exploreFrame === 0 && exploreFade < 1) runExploreFade();
      } else if (exploreFrame !== 0) {
        this.env.cancelAnimationFrame(exploreFrame);
        exploreFrame = 0;
      }
    };

    if (player.status === "finished") {
      draw();
    } else if (run.keepResultVisible) {
      fitTo(result.region_bbox, 600);
      startFrame = this.env.requestAnimationFrame(() => {
        if (isStale()) return;
        draw();
      });
    } else {
      fitTo(result.region_bbox, 600);
      draw();
    }

    const unsubscribe = player.subscribe(draw);

    return {
      run,
      overlay,
      deck,
      draw,
      dispose: () => {
        disposed = true;
        if (startFrame) this.env.cancelAnimationFrame(startFrame);
        removeVisibility();
        unsubscribe();
        cancelReveal();
        if (exploreFrame) this.env.cancelAnimationFrame(exploreFrame);
        map.off("move", onMove);
        if (moveFrame) this.env.cancelAnimationFrame(moveFrame);
      },
    };
  }
}
