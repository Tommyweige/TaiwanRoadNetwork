import type { MapLibreOverlay } from "@deck.gl/maplibre";
import { Info, Layers, Minus, Plus, Scan } from "lucide-react";
import { maplibregl } from "./maplibreSetup";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { APP_VERSION } from "../changelog";
import type { Player } from "../animation/player";
import type { Friend } from "../components/friends";
import type { MetroRoute, SolveOk, ViewBox } from "../types/api";
import {
  INITIAL_CAMERA_MEMORY,
  boundsOf,
  planCamera,
  type CameraEvent,
  type CameraMemory,
  type CameraMove,
  type LngLat,
} from "./camera";
import { FriendMarkers } from "./friendMarkers";
import { googleMapsIcon } from "./googleMapsIcon";
import type { PreparedRun } from "./prepare";
import { motionDuration } from "./motion";
import { shouldAnnounceRouteDraw } from "./routeDraw";
import { SPREAD_MS } from "./searchMotion";

type DeckRuntime = typeof import("./deckRuntime");
import { meetingTitle, routeBounds } from "./routeGeometry";
import {
  BASE_GROUPS,
  layerVisibility,
  loadChoice,
  saveChoice,
  type BaseGroup,
  type BaseLayerChoice,
} from "./baseLayers";
import type { FeatureCollection } from "geojson";
import {
  metroBeforeId,
  metroGeoJSON,
  metroLayerSpec,
  metroStationGeoJSON,
  metroStationLayerSpec,
  METRO_LAYER_ID,
  METRO_SOURCE_ID,
  METRO_STATION_LAYER_ID,
  METRO_STATION_SOURCE_ID,
} from "./metro";
import "./mapLayers.css";
import { TAIWAN_ISLAND } from "./island";
import { baseStyleUrl } from "./style";
import { recolorPreparedRun } from "./prepare";
import { useColorScheme, useThemePreference, type ColorScheme, type ThemePreference } from "../theme";
import { PaintPacer } from "../animation/paintPacer";
import { isDismissTap, markDismissTap } from "./dismissGuard";
import { UI_UPDATE_MS } from "../animation/uiThrottle";
import { FrameWatch, LOW_TIER_SLOW_FRAME_MS, SLOW_FRAME_MS, lowGraphics, type SlowFrames } from "./graphicsTier";
import { TimeSlicePacer, slicePreparedRun } from "./timeSlice";

export interface MapRun {
  result: SolveOk;
  prepared: PreparedRun;
  player: Player;
  /** Title on the meeting pin; undefined shows meetingTitle(result). */
  endLabel?: string;
  /** False for a result without its search animation (no GPU, or frames were too slow). */
  animated?: boolean;
  /** Keep the solved routes, pin, and panel visible throughout (manual replay, bailout, reload). */
  keepResultVisible?: boolean;
  /** Split search geometry into small chunks activated within a per-frame budget. */
  timeSliced?: boolean;
}

interface Props {
  /** Draggable markers to show (friends, or the destination and the people leaving from it). */
  markers: Friend[];
  run: MapRun | null;
  onMapClick: (lng: number, lat: number) => void;
  onMoveMarker: (id: string, lng: number, lat: number) => void;
  /** Final drop after a drag; when set this runs instead of onMoveMarker on dragend. */
  onPlaceMarker?: (id: string, lng: number, lat: number) => void;
  /** A drag ended outside Taiwan island and was put back. */
  onOffIsland?: () => void;
  /** Padding for fitting a run's region, so overlapping UI (sheet, card) doesn't hide it. */
  fitPadding?: FitPadding;
  /** Result whose names label the routes (e.g. after a rename); defaults to run.result. */
  labelResult?: SolveOk;
  /** Current user's friend id (room mode), kept highlighted in spotlight mode (> 10 friends). */
  ownFriendId?: string | null;
  /** Friend hovered/selected in the inspector, highlighted on the map in spotlight mode. */
  highlightedFriendId?: string | null;
  /** Fired when the pointer enters or leaves a friend marker pin on the map. */
  onHoverMarker?: (id: string | null) => void;
  /** Fired when a user right-clicks (desktop) or long-presses (mobile) a friend pin. */
  onMarkerMenu?: (id: string, pos: { x: number; y: number }) => void;
  /** Unread changelog version badge dot on the map info button. */
  hasUnreadUpdate?: boolean;
  /** Opens the changelog dialog from the map info popover. */
  onOpenChangelog?: () => void;
  /** Opens the flippable onboarding walkthrough cards from the map info popover. */
  onOpenOnboarding?: () => void;
  /** Plans a camera move whenever `seq` changes. */
  camera?: CameraRequest | null;
  /** A map click waiting for confirmation; shows a popup there. */
  pending?: { lng: number; lat: number } | null;
  /** Button text in that popup, e.g. 「在這裡加人」. */
  pendingLabel?: string;
  onConfirmPending?: () => void;
  onCancelPending?: () => void;
  /** Filled with a reader of the visible bounds once the map exists; cleared on cleanup. */
  viewboxRef?: MutableRefObject<(() => ViewBox | null) | null>;
  /** Reasons a marker cannot be used, keyed by friend id. */
  markerWarnings?: Record<string, string>;
  /** Friend ids that stay visible but cannot be dragged. Omit when every pin is yours. */
  lockedFriendIds?: ReadonlySet<string>;
  /** 捷運 routes. Empty until they load; the layer toggle still shows. */
  metroRoutes?: MetroRoute[];
  /** True while a finished search is still drawing its routes. */
  onDrawingRoutes?: (drawing: boolean) => void;
  /** True while the route is still being computed. The search spreads across the view. */
  searching?: boolean;
  /** Frames of the search animation came too slowly to keep drawing it. */
  onSlowFrames?: (kind: SlowFrames) => void;
  /** 縣市, 區, and road of the selected point. A click opens Google Maps at its coordinates. */
  pointLabel?: { text: string; href: string; lon: number; lat: number } | null;
  /**
   * When set, the layers button and its menu render into this element.
   * Otherwise they sit inline in the map capsule.
   */
  layersHost?: HTMLElement | null;
  /**
   * When set, the whole control capsule renders into this element
   * instead of sitting on the map. Phone uses this for the … menu.
   */
  controlsHost?: HTMLElement | null;
}

export interface CameraRequest {
  event: "search-pick" | "search-fly" | "tab-switched" | "compute-started" | "room-entered";
  seq: number;
  /** Fly here immediately when ``event`` is ``search-fly``. */
  center?: [number, number];
}

export interface FitPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const DEFAULT_FIT_PADDING: FitPadding = { top: 40, bottom: 40, left: 40, right: 40 };

function markerPoints(markers: Friend[]): LngLat[] {
  return markers.map((marker): LngLat => [marker.lng, marker.lat]);
}

/** Runs one camera move. A `none` move changes nothing. */
function executeMove(map: maplibregl.Map, move: CameraMove, base: FitPadding): void {
  if (move.kind === "none") return;
  if (move.kind === "center") {
    // Offset (not padding, which MapLibre keeps and adds to later fits) centres the point in the
    // part of the map the panel or sheet does not cover.
    const offset: [number, number] = [(base.left - base.right) / 2, (base.top - base.bottom) / 2];
    map.easeTo({ center: move.center, zoom: move.zoom, duration: motionDuration(move.duration), offset });
    return;
  }
  map.fitBounds(move.bounds, {
    padding: { ...base, top: base.top + move.extraTop },
    maxZoom: move.maxZoom,
    duration: motionDuration(move.duration),
  });
}

/** Plans `event`, stores the returned memory, then runs the move. */
function planAndRun(
  map: maplibregl.Map,
  memoryRef: MutableRefObject<CameraMemory>,
  event: CameraEvent,
  markers: Friend[],
  base: FitPadding,
): void {
  const planned = planCamera(memoryRef.current, event, { points: markerPoints(markers), zoom: map.getZoom() });
  memoryRef.current = planned.memory;
  executeMove(map, planned.move, base);
}

/** Value key for fit padding. App builds a new padding object on every render. */
function paddingKey(padding: FitPadding | undefined): string {
  if (!padding) return "";
  return `${padding.top},${padding.bottom},${padding.left},${padding.right}`;
}

/** Duration of the route draw-on once the search finishes. */
/**
 * Search repaint interval while playing, before any back-off: about 30 fps on phones and desktops.
 * Phone runs are prepared lighter; a desktop that cannot keep up backs off towards UI_UPDATE_MS.
 */
const LAYER_FRAME_MS = 1000 / 30 - 2;

/**
 * Canvas resolution cap. Phones report 3; at 3 the map and search canvases are 2.25x the
 * pixels of 2 for thin lines that look the same.
 */
function maxPixelRatio(): number {
  const cap = lowGraphics() ? 1.5 : 2;
  return Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, cap);
}

/** deck.gl overlay resolution: cap at 1.5 on phones (44% fewer pixels shaded than 2, same visual line weight). */
function deckPixelRatio(): number {
  if (typeof window === "undefined") return 1;
  const dpr = window.devicePixelRatio || 1;
  const cap = window.innerWidth < 768 ? 1.5 : 2;
  return Math.min(dpr, cap);
}

const REVEAL_MS = 1500;
/** Exploration trees fade to settled opacity after results. */
const EXPLORE_FADE_MS = 400;
/** Zoom-button ease, matching MapLibre's default ease. */
const ZOOM_MS = 500;
/** Locate re-fit. Shorter than a search-pick frame. */
const LOCATE_MS = 600;

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Visible bounds as [west, south, east, north], or null when the map is gone or the clamped box is empty. */
function currentViewbox(map: maplibregl.Map | null): ViewBox | null {
  if (!map) return null;
  const bounds = map.getBounds();
  const west = clamp(bounds.getWest(), TAIWAN_ISLAND.minLng, TAIWAN_ISLAND.maxLng);
  const south = clamp(bounds.getSouth(), TAIWAN_ISLAND.minLat, TAIWAN_ISLAND.maxLat);
  const east = clamp(bounds.getEast(), TAIWAN_ISLAND.minLng, TAIWAN_ISLAND.maxLng);
  const north = clamp(bounds.getNorth(), TAIWAN_ISLAND.minLat, TAIWAN_ISLAND.maxLat);
  if (west >= east || south >= north) return null;
  return [west, south, east, north];
}

/** Label expression: the local (Chinese) name only, Latin name as a fallback. */
const LOCAL_NAME: maplibregl.ExpressionSpecification = ["coalesce", ["get", "name"], ["get", "name:latin"]];

/** Show local names on every text label of the freshly loaded style, keeping highway route shields intact. */
function applyLocalNames(map: maplibregl.Map): void {
  for (const layer of map.getStyle().layers) {
    if (layer.type === "symbol" && layer.layout?.["text-field"] !== undefined && !layer.id.includes("shield")) {
      map.setLayoutProperty(layer.id, "text-field", LOCAL_NAME);
    }
  }
}

/** Lift Taiwan landmass vs ocean separation cleanly while keeping dark-mode roads quiet behind routes. */
function applyMapMood(map: maplibregl.Map, scheme: ColorScheme): void {
  const style = map.getStyle();
  if (!style?.layers) return;
  for (const layer of style.layers) {
    if (layer.type === "background") {
      map.setPaintProperty(
        layer.id,
        "background-color",
        scheme === "dark" ? "#22262b" : "#f4f3ef",
      );
    } else if (layer.id === "water" && layer.type === "fill") {
      map.setPaintProperty(
        layer.id,
        "fill-color",
        scheme === "dark" ? "#0f1318" : "#cddde6",
      );
    } else if (
      scheme === "dark" &&
      layer.id.startsWith("aeroway_")
    ) {
      if (layer.type === "line") {
        map.setPaintProperty(layer.id, "line-color", "#2d333b");
      } else if (layer.type === "fill") {
        map.setPaintProperty(layer.id, "fill-color", "#2a3038");
      }
    } else if (
      scheme === "dark" &&
      layer.type === "line" &&
      layer.id.startsWith("waterway")
    ) {
      map.setPaintProperty(layer.id, "line-color", "#141a21");
    } else if (
      scheme === "light" &&
      layer.type === "fill" &&
      (layer.id === "park" || layer.id.startsWith("landcover_") || layer.id.startsWith("landuse_"))
    ) {
      map.setPaintProperty(layer.id, "fill-color", "#e1ebdc");
    } else if (scheme === "dark" && layer.type === "line") {
      if (layer.id === "highway_motorway_inner" || layer.id === "highway_major_inner") {
        map.setPaintProperty(layer.id, "line-color", "#292e36");
      } else if (layer.id === "highway_motorway_casing" || layer.id === "highway_major_casing") {
        map.setPaintProperty(layer.id, "line-color", "rgba(96, 104, 114, 0.5)");
      } else if (layer.id === "highway_motorway_subtle" || layer.id === "highway_major_subtle") {
        map.setPaintProperty(layer.id, "line-color", "rgba(84, 92, 102, 0.48)");
      } else if (layer.id === "highway_minor") {
        map.setPaintProperty(layer.id, "line-color", "#2b3038");
      }
    } else if (
      scheme === "dark" &&
      layer.type === "symbol" &&
      (layer.id.startsWith("label_city") || layer.id.startsWith("place_city"))
    ) {
      map.setPaintProperty(layer.id, "text-color", "#d8dde3");
      map.setPaintProperty(layer.id, "text-halo-color", "rgba(15, 19, 24, 0.92)");
    } else if (
      scheme === "light" &&
      layer.type === "symbol" &&
      (layer.id.startsWith("label_city") || layer.id.startsWith("place_city"))
    ) {
      map.setPaintProperty(layer.id, "text-color", "#2c3138");
      map.setPaintProperty(layer.id, "text-halo-color", "rgba(255, 255, 255, 0.92)");
      map.setPaintProperty(layer.id, "text-halo-width", 1.8);
    }
  }
}

function applyChoice(map: maplibregl.Map, choice: BaseLayerChoice): void {
  const ids = map.getStyle().layers.map((l) => l.id);
  for (const [id, v] of Object.entries(layerVisibility(ids, choice))) {
    map.setLayoutProperty(id, "visibility", v);
  }
}

/** Add a GeoJSON source once, then refresh its data. Visibility of an existing layer is applyChoice's job. */
function upsertGeoJSON(
  map: maplibregl.Map,
  sourceId: string,
  data: FeatureCollection,
  addLayer: () => void,
): void {
  const source = map.getSource(sourceId);
  if (source?.type === "geojson") {
    (source as maplibregl.GeoJSONSource).setData(data);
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
  map: maplibregl.Map,
  choice: BaseLayerChoice,
  routes: MetroRoute[],
  scheme: ColorScheme,
  hasActiveRoutes: boolean,
): void {
  const lineVisibility = choice.metro ? "visible" : "none";
  const nameVisibility = choice.metro && choice.metroStationNames ? "visible" : "none";
  upsertGeoJSON(map, METRO_SOURCE_ID, cachedMetroLines(routes), () => {
    map.addLayer(metroLayerSpec(lineVisibility, hasActiveRoutes), metroBeforeId(map.getStyle().layers));
  });
  upsertGeoJSON(map, METRO_STATION_SOURCE_ID, cachedMetroStations(routes), () => {
    map.addLayer(metroStationLayerSpec(nameVisibility, scheme, hasActiveRoutes));
  });
}

function setMetroVisibility(map: maplibregl.Map, choice: BaseLayerChoice): void {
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

export default function MapView({
  markers,
  run,
  onMapClick,
  onMoveMarker,
  onPlaceMarker,
  onOffIsland,
  fitPadding,
  labelResult,
  ownFriendId = null,
  highlightedFriendId = null,
  onHoverMarker,
  onMarkerMenu,
  hasUnreadUpdate = false,
  onOpenChangelog,
  onOpenOnboarding,
  camera,
  pending,
  pendingLabel,
  onConfirmPending,
  onCancelPending,
  viewboxRef,
  markerWarnings,
  lockedFriendIds,
  layersHost = null,
  controlsHost = null,
  metroRoutes = [],
  onDrawingRoutes,
  searching = false,
  pointLabel = null,
  onSlowFrames,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const [deck, setDeck] = useState<DeckRuntime | null>(null);
  const markersRef = useRef<FriendMarkers | null>(null);
  const pendingPopupRef = useRef<maplibregl.Popup | null>(null);
  const clickRef = useRef(onMapClick);
  clickRef.current = onMapClick;
  const placeRef = useRef(onPlaceMarker);
  placeRef.current = onPlaceMarker;
  const refuseRef = useRef(onOffIsland);
  refuseRef.current = onOffIsland;
  const lastClickRef = useRef<{ ms: number; x: number; y: number } | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const confirmRef = useRef(onConfirmPending);
  confirmRef.current = onConfirmPending;
  const cancelRef = useRef(onCancelPending);
  cancelRef.current = onCancelPending;
  /** Set while a close is caused by confirm or by `pending` becoming null, so that close does not cancel. */
  const ignoreCloseRef = useRef(false);
  // Read when a move is fitted. Padding changes are compared by value below.
  const fitPaddingRef = useRef(fitPadding);
  fitPaddingRef.current = fitPadding;
  const memoryRef = useRef<CameraMemory>(INITIAL_CAMERA_MEMORY);
  const markersDataRef = useRef(markers);
  markersDataRef.current = markers;
  const runDataRef = useRef(run);
  runDataRef.current = run;
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const onDrawingRef = useRef(onDrawingRoutes);
  onDrawingRef.current = onDrawingRoutes;
  const onSlowRef = useRef(onSlowFrames);
  onSlowRef.current = onSlowFrames;
  const pointLabelRef = useRef(pointLabel);
  pointLabelRef.current = pointLabel;
  const pointMarkerRef = useRef<maplibregl.Marker | null>(null);
  const paddingKeySeen = useRef<string | null>(null);
  const paddingNow = paddingKey(fitPadding);
  // Read on every draw, so a rename relabels the routes without restarting the run.
  const labelResultRef = useRef(labelResult);
  labelResultRef.current = labelResult;
  const ownFriendIdRef = useRef(ownFriendId);
  ownFriendIdRef.current = ownFriendId;
  const highlightedFriendIdRef = useRef(highlightedFriendId);
  highlightedFriendIdRef.current = highlightedFriendId;
  const onHoverMarkerRef = useRef(onHoverMarker);
  onHoverMarkerRef.current = onHoverMarker;
  const onMarkerMenuRef = useRef(onMarkerMenu);
  onMarkerMenuRef.current = onMarkerMenu;
  /** Redraws the current run's frame; null when there is no run. */
  const drawRef = useRef<(() => void) | null>(null);
  const scheme = useColorScheme();
  const schemeRef = useRef<ColorScheme>(scheme);
  schemeRef.current = scheme;
  const appliedSchemeRef = useRef<ColorScheme>(scheme);
  const themedPrepared = useMemo(() => (run ? recolorPreparedRun(run.prepared, scheme) : null), [run, scheme]);
  const themedPreparedRef = useRef(themedPrepared);
  themedPreparedRef.current = themedPrepared;
  const slicedRun = useMemo(
    () => (run?.timeSliced && themedPrepared ? slicePreparedRun(themedPrepared) : null),
    [run?.timeSliced, themedPrepared],
  );
  const slicedRunRef = useRef(slicedRun);
  slicedRunRef.current = slicedRun;
  const [choice, setChoice] = useState<BaseLayerChoice>(() => loadChoice());
  const [mapLoaded, setMapLoaded] = useState(false);
  const [attribOpen, setAttribOpen] = useState(false);
  const [zoomStop, setZoomStop] = useState({ min: false, max: false });
  const attribRootRef = useRef<HTMLDivElement>(null);
  const attribBodyRef = useRef<HTMLDivElement>(null);
  const attribNodeRef = useRef<HTMLElement | null>(null);
  const choiceRef = useRef(choice);
  choiceRef.current = choice;
  const metroRef = useRef(metroRoutes);
  metroRef.current = metroRoutes;
  /** Set once the style's layers exist. Not isStyleLoaded(): that stays false while tiles load, which would drop toggles. */
  const styleReadyRef = useRef(false);

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    ignoreCloseRef.current = false;
    let alive = true;
    const initialScheme = schemeRef.current;
    appliedSchemeRef.current = initialScheme;
    const wideDesktop = typeof window !== "undefined" && window.innerWidth > 960;
    const compactPhone = typeof window !== "undefined" && window.innerWidth < 768;
    const map = new maplibregl.Map({
      container: container.current,
      style: baseStyleUrl(initialScheme),
      center: wideDesktop ? [121.62, 23.78] : [120.98, 23.18],
      zoom: wideDesktop ? 7.25 : 6.75,
      attributionControl: false,
      pixelRatio: maxPixelRatio(),
      doubleClickZoom: false,
      fadeDuration: compactPhone ? 80 : 120,
      maxTileCacheSize: compactPhone ? 36 : 96,
      maxTileCacheZoomLevels: 4,
      refreshExpiredTiles: false,
      collectResourceTiming: false,
    });
    map.on("style.load", () => {
      styleReadyRef.current = true;
      applyLocalNames(map);
      applyMapMood(map, appliedSchemeRef.current);
      applyChoice(map, choiceRef.current);
      syncMetro(map, choiceRef.current, metroRef.current, schemeRef.current, runDataRef.current !== null);
    });
    map.on("load", () => {
      if (alive) setMapLoaded(true);
    });
    // The basemap names a few sprites it does not ship (e.g. circle-11): a blank one ends the warning.
    map.on("styleimagemissing", (event: { id: string }) => {
      if (map.hasImage(event.id)) return;
      map.addImage(event.id, { width: 1, height: 1, data: new Uint8Array(4) });
    });
    const syncZoom = () => {
      const min = map.getZoom() <= map.getMinZoom();
      const max = map.getZoom() >= map.getMaxZoom();
      setZoomStop((prev) => (prev.min === min && prev.max === max ? prev : { min, max }));
    };
    map.on("zoom", syncZoom);
    syncZoom();
    // Pins that share a spot fan out by screen distance, so re-check when the zoom settles.
    map.on("zoomend", () => markersRef.current?.spread());
    // Text links only. The capsule's own button folds and opens them.
    map.addControl(new maplibregl.AttributionControl({ compact: false }));
    const attrib = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
    if (attrib instanceof HTMLElement) {
      attribNodeRef.current = attrib;
      const attribToggle = attrib.querySelector(".maplibregl-ctrl-attrib-button");
      attribToggle?.setAttribute("hidden", "");
      attribToggle?.setAttribute("aria-hidden", "true");
      if (attribBodyRef.current && attrib.parentElement !== attribBodyRef.current) {
        attribBodyRef.current.appendChild(attrib);
      }
    }
    const pendingPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, offset: 12 });
    pendingPopup.on("close", () => {
      if (ignoreCloseRef.current) return;
      cancelRef.current?.();
    });
    // deck.gl loads after the map: placing friends does not need it.
    void import("./deckRuntime").then((rt) => {
      if (!alive) return;
      const overlay = new rt.MapLibreOverlay({
        interleaved: false,
        useDevicePixels: deckPixelRatio(),
        layers: [],
      });
      map.addControl(overlay);
      overlayRef.current = overlay;
      setDeck(rt);
    });
    map.on("click", (e: maplibregl.MapMouseEvent) => {
      if (pendingRef.current != null) {
        cancelRef.current?.();
        return;
      }
      if (isDismissTap()) return;
      const now = performance.now();
      const prev = lastClickRef.current;
      lastClickRef.current = { ms: now, x: e.point.x, y: e.point.y };
      // Ignore the second click of a fast double-click so it never drops two stacked pins.
      if (prev && now - prev.ms < 350 && Math.hypot(e.point.x - prev.x, e.point.y - prev.y) < 24) {
        return;
      }
      clickRef.current(e.lngLat.lng, e.lngLat.lat);
    });
    // Programmatic moves have no originalEvent, so only a person's pan or zoom counts.
    map.on("movestart", (event) => {
      if (!event.originalEvent) return;
      planAndRun(
        map,
        memoryRef,
        { type: "user-moved-map" },
        markersDataRef.current,
        fitPaddingRef.current ?? DEFAULT_FIT_PADDING,
      );
    });
    mapRef.current = map;
    pendingPopupRef.current = pendingPopup;
    markersRef.current = new FriendMarkers(
      map,
      onMoveMarker,
      () => refuseRef.current?.(),
      (id, lng, lat) => placeRef.current?.(id, lng, lat),
      (id) => onHoverMarkerRef.current?.(id),
      (id, pos) => onMarkerMenuRef.current?.(id, pos),
    );
    if (viewboxRef) viewboxRef.current = () => currentViewbox(mapRef.current);
    return () => {
      alive = false;
      if (viewboxRef) viewboxRef.current = null;
      ignoreCloseRef.current = true;
      markersRef.current?.destroy();
      markersRef.current = null;
      overlayRef.current = null;
      pendingPopupRef.current = null;
      mapRef.current = null;
      map.off("zoom", syncZoom);
      map.remove();
    };
    // Created once; onMoveMarker is kept current by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- map is created once; onMoveMarker is updated below and viewboxRef is written only at mount
  }, []);

  // Confirmation popup for a click that is waiting. A close from confirm or from `pending` clearing does not cancel.
  useEffect(() => {
    const map = mapRef.current;
    const popup = pendingPopupRef.current;
    if (!map || !popup) return;
    if (pending == null) {
      if (popup.isOpen()) {
        ignoreCloseRef.current = true;
        popup.remove();
      }
      ignoreCloseRef.current = false;
      return;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "primary";
    button.textContent = pendingLabel ?? "";
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      ignoreCloseRef.current = true;
      confirmRef.current?.();
    });
    popup.setLngLat([pending.lng, pending.lat]).setDOMContent(button);
    if (!popup.isOpen()) popup.addTo(map);
  }, [pending, pendingLabel]);

  // 縣市, 區, and the road, sitting on that point. The pin marks it as a Google Maps link.
  useEffect(() => {
    const map = mapRef.current;
    pointMarkerRef.current?.remove();
    pointMarkerRef.current = null;
    if (!map || !pointLabel) return;
    const link = document.createElement("a");
    link.className = "map-point-label";
    link.href = pointLabel.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", `${pointLabel.text}，Google 地圖`);
    const text = document.createElement("span");
    const parts = pointLabel.text.split(" ");
    if (parts.length > 1) {
      const main = document.createElement("strong");
      main.textContent = parts[0] ?? "";
      const sub = document.createElement("span");
      sub.className = "map-point-label__sub";
      sub.textContent = ` · ${parts.slice(1).join(" ")}`;
      text.append(main, sub);
    } else {
      text.textContent = pointLabel.text;
    }
    link.append(googleMapsIcon(), text);
    link.title = "在 Google 地圖開啟";
    link.addEventListener("pointerdown", (event) => event.stopPropagation());
    link.addEventListener("mousedown", (event) => event.stopPropagation());
    link.addEventListener("click", (event) => event.stopPropagation());
    const marker = new maplibregl.Marker({ element: link, anchor: "bottom", offset: [0, -40] })
      .setLngLat([pointLabel.lon, pointLabel.lat])
      .addTo(map);
    pointMarkerRef.current = marker;
    const pulseEl = document.createElement("div");
    pulseEl.className = "meeting-pulse-ring";
    pulseEl.setAttribute("aria-hidden", "true");
    const pulseMarker = new maplibregl.Marker({ element: pulseEl, anchor: "center" })
      .setLngLat([pointLabel.lon, pointLabel.lat])
      .addTo(map);
    return () => {
      marker.remove();
      pulseMarker.remove();
      if (pointMarkerRef.current === marker) pointMarkerRef.current = null;
    };
  }, [pointLabel]);

  // Escape cancels only while a confirmation is open.
  useEffect(() => {
    if (pending == null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      cancelRef.current?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending]);

  // Plan when seq changes. Markers and the run are read from refs so only seq retriggers.
  useEffect(() => {
    const map = mapRef.current;
    const request = cameraRef.current;
    if (!map || !request) return;
    // A tab that already has a run is framed by the run effect.
    if (request.event === "tab-switched" && runDataRef.current) return;
    if (request.event === "search-fly" && request.center !== undefined) {
      const offset: [number, number] = [
        ((fitPaddingRef.current ?? DEFAULT_FIT_PADDING).left -
          (fitPaddingRef.current ?? DEFAULT_FIT_PADDING).right) /
          2,
        ((fitPaddingRef.current ?? DEFAULT_FIT_PADDING).top -
          (fitPaddingRef.current ?? DEFAULT_FIT_PADDING).bottom) /
          2,
      ];
      map.easeTo({
        center: request.center,
        zoom: Math.max(map.getZoom(), 13),
        duration: motionDuration(800),
        offset,
      });
      return;
    }
    const event: CameraEvent =
      request.event === "search-pick"
        ? { type: "point-added", source: "search" }
        : request.event === "compute-started"
          ? { type: "compute-started" }
          : request.event === "room-entered"
            ? { type: "room-entered" }
            : { type: "tab-switched" };
    planAndRun(
      map,
      memoryRef,
      event,
      markersDataRef.current,
      fitPaddingRef.current ?? DEFAULT_FIT_PADDING,
    );
  }, [camera?.seq]);

  // Replay the last automatic move when the map resizes or the fit-padding numbers change.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let timer = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        planAndRun(
          map,
          memoryRef,
          { type: "viewport-resized" },
          markersDataRef.current,
          fitPaddingRef.current ?? DEFAULT_FIT_PADDING,
        );
      }, 250);
    };
    map.on("resize", schedule);
    if (paddingKeySeen.current !== null && paddingKeySeen.current !== paddingNow) schedule();
    paddingKeySeen.current = paddingNow;
    return () => {
      window.clearTimeout(timer);
      map.off("resize", schedule);
    };
  }, [paddingNow]);

  // Switch basemap live on prefers-color-scheme change without destroying deck.gl overlay or markers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || appliedSchemeRef.current === scheme) return;
    appliedSchemeRef.current = scheme;
    styleReadyRef.current = false;
    map.setStyle?.(baseStyleUrl(scheme), { diff: false });
  }, [scheme]);

  // Close attribution popover on outside tap or Escape.
  useEffect(() => {
    if (!attribOpen) return;
    const onDown = (event: globalThis.PointerEvent) => {
      if (attribRootRef.current?.contains(event.target as Node)) return;
      markDismissTap();
      setAttribOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAttribOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [attribOpen]);

  // Remember the base-layer choice and apply it (style.load applies it on first load).
  useEffect(() => {
    saveChoice(choice);
    const map = mapRef.current;
    if (map && styleReadyRef.current) {
      applyChoice(map, choice);
      syncMetro(map, choice, metroRef.current, schemeRef.current, runDataRef.current !== null);
    }
  }, [choice]);

  // Route overlays must not leave the basemap layers hidden; re-apply the user's toggles when a run appears.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    applyChoice(map, choiceRef.current);
    setMetroVisibility(map, choiceRef.current);
    const active = run !== null;
    if (map.getLayer?.(METRO_LAYER_ID)) {
      map.setPaintProperty?.(METRO_LAYER_ID, "line-opacity", active ? 0.3 : 0.5);
    }
    if (map.getLayer?.(METRO_STATION_LAYER_ID)) {
      map.setPaintProperty?.(METRO_STATION_LAYER_ID, "text-opacity", active ? 0.78 : 0.95);
    }
  }, [run]);

  // Resize when chrome panels grow or shrink, only when dimensions actually changed.
  useEffect(() => {
    const el = container.current;
    const map = mapRef.current;
    if (!el || !map) return;
    if (typeof ResizeObserver === "undefined") {
      map.resize?.();
      return;
    }
    let lastW = el.clientWidth;
    let lastH = el.clientHeight;
    let raf = 0;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      const w = rect ? Math.round(rect.width) : el.clientWidth;
      const h = rect ? Math.round(rect.height) : el.clientHeight;
      if (w === lastW && h === lastH) return;
      lastW = w;
      lastH = h;
      raf ||= requestAnimationFrame(() => {
        raf = 0;
        map.resize?.();
      });
    });
    ro.observe(el);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  // Routes often arrive after the style. Draw them without waiting for another toggle.
  useEffect(() => {
    const map = mapRef.current;
    if (map && styleReadyRef.current) {
      syncMetro(map, choiceRef.current, metroRoutes, schemeRef.current, runDataRef.current !== null);
    }
  }, [metroRoutes]);

  useEffect(() => {
    markersRef.current?.setMoveHandler(onMoveMarker);
    markersRef.current?.setPlaceHandler(onPlaceMarker ?? null);
    markersRef.current?.setRefuseHandler(() => onOffIsland?.());
    markersRef.current?.setHoverHandler((id) => onHoverMarkerRef.current?.(id));
    markersRef.current?.setMenuHandler((id, pos) => onMarkerMenuRef.current?.(id, pos));
  }, [onMoveMarker, onPlaceMarker, onOffIsland]);

  useEffect(() => {
    markersRef.current?.setHighlighted(highlightedFriendId ?? null);
  }, [highlightedFriendId]);

  useEffect(() => {
    markersRef.current?.sync(markers, markerWarnings ?? {}, lockedFriendIds);
  }, [markers, markerWarnings, lockedFriendIds]);

  useEffect(() => {
    const meetingPt = run?.result?.meeting
      ? ([run.result.meeting.lon, run.result.meeting.lat] as [number, number])
      : null;
    const pt: [number, number] | null = meetingPt ?? (pointLabel ? [pointLabel.lon, pointLabel.lat] : null);
    markersRef.current?.setAvoidPoint(pt);
  }, [run, pointLabel]);

  // Redraw deck layers on every player change (each frame while playing).
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !deck) return;
    if (!run) {
      overlay.setProps({ layers: [] });
      return;
    }
    let disposed = false;
    const isStale = () => disposed || runDataRef.current !== run;
    const { player, prepared, result } = run;
    const projectToScreen = (p: [number, number]): [number, number] => {
      const q = mapRef.current?.project(p);
      return q ? [q.x, q.y] : [0, 0];
    };
    // Route draw-on progress: runs 0 -> 1 once the player finishes, back to 0 when it leaves finished.
    // When keepResultVisible is set (manual replay, FrameWatch bailout, reload), keep reveal at 1.
    let reveal = run.keepResultVisible ? 1 : 0;
    let revealStart: number | null = null;
    let exploreFade = 0;
    let exploreStart: number | null = null;
    let frame = 0;
    let wasPlaying = player.status === "playing";
    // Repaint the search at ~30 fps; back off towards 4 Hz (the pre-pacer rate) if frames run slow.
    const pacer = new PaintPacer(LAYER_FRAME_MS, UI_UPDATE_MS);
    const slicePacer = slicedRunRef.current ? new TimeSlicePacer(slicedRunRef.current.totalChunks) : null;
    // Frames far slower than that (no GPU): stop animating and show the result instead.
    const watch = new FrameWatch(run.timeSliced ? LOW_TIER_SLOW_FRAME_MS : SLOW_FRAME_MS);
    let slowFired = false;
    const watchFrame = (now: number): boolean => {
      if (run.animated === false || slowFired) return slowFired;
      const slow = watch.frame(now, document.visibilityState === "hidden");
      if (slow !== null) {
        slowFired = true;
        onSlowRef.current?.(slow);
      }
      return slowFired;
    };
    // Back from another app or tab: that time away is not a slow frame.
    const onShow = () => watch.reset();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", onShow);
    let lastLabelKey: string | null = null;
    const labelKeyNow = (): string => {
      const currentResult = labelResultRef.current ?? result;
      const pinTitle = pointLabelRef.current ? "" : (run.endLabel ?? meetingTitle(currentResult));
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
      const now = performance.now();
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
        const fadeMs = motionDuration(EXPLORE_FADE_MS);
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
      const activeSliced = slicedRunRef.current;
      const activeChunks = slicePacer && activeSliced ? slicePacer.step(now) : undefined;
      overlay.setProps({
        layers: deck.buildLayers({
          run: themedPreparedRef.current ?? prepared,
          result: labelResultRef.current ?? result,
          stepOf: (id) => player.currentStep(id),
          finished: player.status === "finished",
          reveal,
          exploreFade,
          endLabel: pointLabelRef.current ? "" : run.endLabel,
          project: projectToScreen,
          scheme: schemeRef.current,
          showResult: player.status === "finished" || Boolean(run.keepResultVisible),
          ownFriendId: ownFriendIdRef.current,
          highlightedFriendId: highlightedFriendIdRef.current,
          ...(activeSliced && activeChunks !== undefined ? { sliced: { run: activeSliced, activeChunks } } : {}),
          hideSettledTrees: true,
          hideRoads: true,
        }),
      });
    };
    const render = (force = false) => paintLayers(force);
    // Label placement depends on the view, so re-place labels only when the visible label set changes.
    let moveFrame = 0;
    const onMove = () => {
      moveFrame ||= requestAnimationFrame(() => {
        moveFrame = 0;
        if (isStale()) return;
        if (player.status === "playing") return;
        if (player.status === "finished" && reveal >= 1 && exploreFade >= 1 && lastLabelKey !== null) {
          if (labelKeyNow() === lastLabelKey) return;
        }
        render();
      });
    };
    mapRef.current?.on("move", onMove);
    let drawing = false;
    const announce = (next: boolean) => {
      if (drawing === next) return;
      drawing = next;
      onDrawingRef.current?.(next);
    };
    const tick = (now: number) => {
      if (isStale()) return;
      watchFrame(now);
      revealStart ??= now;
      const ms = motionDuration(REVEAL_MS);
      reveal = ms <= 0 ? 1 : easeOutCubic(Math.min(1, (now - revealStart) / ms));
      announce(shouldAnnounceRouteDraw(true, reveal, ms));
      render(true);
      const fadeDone = motionDuration(EXPLORE_FADE_MS) <= 0 || exploreFade >= 1;
      frame = !isStale() && (reveal < 1 || !fadeDone) ? requestAnimationFrame(tick) : 0;
    };
    const cancelReveal = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      revealStart = null;
      reveal = run.keepResultVisible ? 1 : 0;
      exploreFade = 0;
      exploreStart = null;
      lastLabelKey = null;
      announce(false);
    };
    const frameRoutes = () => {
      const map = mapRef.current;
      if (!map) return;
      // The search covered the whole region; the result is the routes, so frame those as they draw on.
      planAndRun(
        map,
        memoryRef,
        { type: "result-ready", bounds: routeBounds(result) },
        markersDataRef.current,
        fitPaddingRef.current ?? DEFAULT_FIT_PADDING,
      );
    };
    const fitTo = ([minLon, minLat, maxLon, maxLat]: [number, number, number, number], duration: number) =>
      mapRef.current?.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        { padding: fitPaddingRef.current ?? DEFAULT_FIT_PADDING, maxZoom: 14, duration: motionDuration(duration) },
      );
    let exploreFrame = 0;
    let routesFramed = false;
    const runExploreFade = () => {
      if (isStale()) {
        exploreFrame = 0;
        return;
      }
      if (player.status !== "finished" || frame !== 0) {
        exploreFrame = 0;
        return;
      }
      render(true);
      const now = performance.now();
      exploreStart ??= now;
      const fadeMs = motionDuration(EXPLORE_FADE_MS);
      const done = fadeMs <= 0 || now - exploreStart >= fadeMs;
      exploreFrame = !isStale() && !done ? requestAnimationFrame(runExploreFade) : 0;
    };
    const draw = () => {
      if (isStale()) return;
      const ms = run.keepResultVisible ? 0 : motionDuration(REVEAL_MS);
      if (player.status !== "finished") cancelReveal();
      else if (ms <= 0) {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        const first = reveal === 0;
        reveal = 1;
        announce(false);
        if (first || (run.keepResultVisible && !routesFramed)) {
          routesFramed = true;
          frameRoutes();
        }
      } else if (reveal < 1 && !frame) {
        announce(true);
        frame = requestAnimationFrame(tick);
        if (reveal === 0) frameRoutes();
      }
      render(player.status === "finished" || player.status === "paused");
      if (player.status === "finished") {
        // Reveal's tick loop already drives exploreFade; only start a separate loop if tick is not running.
        if (frame === 0 && exploreFrame === 0 && exploreFade < 1) runExploreFade();
      } else if (exploreFrame !== 0) {
        cancelAnimationFrame(exploreFrame);
        exploreFrame = 0;
      }
    };
    // A finished run draws its route on this same frame. An idle run shows the region first.
    if (player.status === "finished") draw();
    else if (run.keepResultVisible) {
      // Result is already visible; frame the search region and yield one frame so React paints controls first.
      fitTo(result.region_bbox, 600);
      const startFrame = requestAnimationFrame(() => {
        if (isStale()) return;
        draw();
      });
      const unsubscribe = player.subscribe(draw);
      drawRef.current = draw;
      return () => {
        disposed = true;
        cancelAnimationFrame(startFrame);
        document.removeEventListener("visibilitychange", onShow);
        window.removeEventListener("pageshow", onShow);
        drawRef.current = null;
        unsubscribe();
        cancelReveal();
        if (exploreFrame) cancelAnimationFrame(exploreFrame);
        mapRef.current?.off("move", onMove);
        if (moveFrame) cancelAnimationFrame(moveFrame);
      };
    } else {
      fitTo(result.region_bbox, 600);
      draw();
    }
    const unsubscribe = player.subscribe(draw);
    drawRef.current = draw;
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", onShow);
      drawRef.current = null;
      unsubscribe();
      cancelReveal();
      if (exploreFrame) cancelAnimationFrame(exploreFrame);
      mapRef.current?.off("move", onMove);
      if (moveFrame) cancelAnimationFrame(moveFrame);
    };
  }, [run, deck]);

  // Pre-warm deck.gl WebGL shaders one layer per idle slice while there is no run,
  // so pressing 找集合點 does not stall for ~1.5s compiling shaders synchronously.
  const warmedRef = useRef(false);
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !deck || run || searching || warmedRef.current || lowGraphics()) return;
    const layers = deck.warmupLayers(true);
    let idx = 0;
    let cancelled = false;
    let timer = 0;
    let idle = 0;
    const ric = (
      window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        cancelIdleCallback?: (id: number) => void;
      }
    ).requestIdleCallback;
    const cic = (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    const schedule = (fn: () => void) => {
      if (typeof ric === "function") idle = ric(fn, { timeout: 1000 });
      else timer = window.setTimeout(fn, 250);
    };
    const step = () => {
      if (cancelled || runDataRef.current) return;
      if (idx >= layers.length) {
        warmedRef.current = true;
        overlay.setProps({ layers: [] });
        return;
      }
      overlay.setProps({ layers: [layers[idx++]!] });
      schedule(step);
    };
    timer = window.setTimeout(() => schedule(step), 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (idle && typeof cic === "function") cic(idle);
    };
  }, [deck, run, searching]);

  // While the route is still computing, grow a soft search across the current view.
  useEffect(() => {
    const overlay = overlayRef.current;
    const map = mapRef.current;
    if (!overlay || !map || !deck) return;
    if (!searching || run) {
      overlay.setProps({ layers: [] });
      return;
    }
    // Without a GPU every frame of the full-view glow is slow; the panel's progress says enough.
    if (lowGraphics()) {
      overlay.setProps({ layers: [] });
      return;
    }
    const paint = (elapsedMs: number) => {
      const bounds = map.getBounds();
      overlay.setProps({
        layers: deck.spreadLayers(
          markersDataRef.current,
          elapsedMs,
          [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
          schemeRef.current,
        ),
      });
    };
    if (motionDuration(SPREAD_MS) <= 0) {
      paint(SPREAD_MS);
      return;
    }
    const started = performance.now();
    const spreadPacer = new PaintPacer(LAYER_FRAME_MS, UI_UPDATE_MS);
    let frame = requestAnimationFrame(function tick(now: number) {
      if (!document.hidden && spreadPacer.frame(now)) paint(now - started);
      frame = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(frame);
      overlay.setProps({ layers: [] });
    };
  }, [searching, run, deck]);

  // New labels or theme change: redraw the current frame without refitting or resetting reveal.
  useEffect(() => {
    drawRef.current?.();
  }, [labelResult, scheme, themedPrepared, ownFriendId, highlightedFriendId]);

  // The phone menu portals the capsule into another node, so park the attribution there again.
  useLayoutEffect(() => {
    const node = attribNodeRef.current;
    const body = attribBodyRef.current;
    if (node && body && node.parentElement !== body) body.appendChild(node);
  });

  const layers = (
    <BaseLayerControl
      choice={choice}
      hosted={layersHost != null}
      labeled={controlsHost != null}
      onToggle={(key, on) => setChoice((c) => ({ ...c, [key]: on }))}
    />
  );
  const locate = () => {
    const map = mapRef.current;
    if (!map || markers.length === 0) return;
    map.fitBounds(boundsOf(markerPoints(markers)), {
      padding: fitPaddingRef.current ?? DEFAULT_FIT_PADDING,
      maxZoom: 14,
      duration: motionDuration(LOCATE_MS),
    });
  };

  const menu = controlsHost != null;
  const capsule = (
    <div className={menu ? "map-capsule map-capsule--menu" : "map-capsule"}>
        <button
          type="button"
          aria-label="放大"
          title="放大"
          disabled={zoomStop.max}
          onClick={() => mapRef.current?.zoomIn({ duration: motionDuration(ZOOM_MS) })}
        >
          <Plus aria-hidden />
          {menu && (
            <span className="map-capsule__label" aria-hidden="true">
              放大
            </span>
          )}
        </button>
        <button
          type="button"
          aria-label="縮小"
          title="縮小"
          disabled={zoomStop.min}
          onClick={() => mapRef.current?.zoomOut({ duration: motionDuration(ZOOM_MS) })}
        >
          <Minus aria-hidden />
          {menu && (
            <span className="map-capsule__label" aria-hidden="true">
              縮小
            </span>
          )}
        </button>
        {layersHost ? createPortal(layers, layersHost) : layers}
        <button type="button" aria-label="對準標記" title="對準標記" disabled={markers.length === 0} onClick={locate}>
          <Scan aria-hidden />
          {menu && (
            <span className="map-capsule__label" aria-hidden="true">
              對準標記
            </span>
          )}
        </button>
        <div className="map-attrib" ref={attribRootRef}>
          <button
            type="button"
            className="map-capsule__info"
            aria-label="地圖出處"
            title="地圖出處"
            aria-expanded={attribOpen}
            aria-controls="map-attribution"
            onClick={() => setAttribOpen((open) => !open)}
          >
            <Info aria-hidden />
            {hasUnreadUpdate && <span className="map-info-dot" aria-hidden />}
            {menu && (
              <span className="map-capsule__label" aria-hidden="true">
                地圖出處
              </span>
            )}
          </button>
          <div id="map-attribution" className="map-attrib__body" hidden={!attribOpen}>
            <div ref={attribBodyRef} />
            <p className="map-attrib__author">
              網站製作 ·{" "}
              <a
                href="https://tommypan.com/?utm_source=yuenajian&utm_medium=map_info"
                target="_blank"
                rel="noopener"
              >
                Tommy Pan ↗
              </a>
            </p>
            <div className="map-attrib__version">
              <span>約哪見 v{APP_VERSION}</span>
              <span className="map-attrib__links">
                {onOpenOnboarding && (
                  <button
                    type="button"
                    className="map-attrib__changelog"
                    onClick={() => {
                      setAttribOpen(false);
                      onOpenOnboarding();
                    }}
                  >
                    使用說明
                  </button>
                )}
                {onOpenChangelog && (
                  <button
                    type="button"
                    className="map-attrib__changelog"
                    onClick={() => {
                      setAttribOpen(false);
                      onOpenChangelog();
                    }}
                  >
                    更新紀錄
                  </button>
                )}
                <a
                  className="map-attrib__changelog"
                  href="https://forms.gle/UAqCehRz3uKode969"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  問題回報 ↗
                </a>
              </span>
            </div>
          </div>
        </div>
      </div>
  );

  return (
    <div className="map-wrap">
      <div ref={container} className="map" />
      {!mapLoaded && (
        <p className="map-loading" role="status">
          地圖載入中…
        </p>
      )}
      {controlsHost ? createPortal(capsule, controlsHost) : capsule}
    </div>
  );
}

/** Layers button with a checklist of base-map layer groups. */
function BaseLayerControl({
  choice,
  hosted,
  labeled = false,
  onToggle,
}: {
  choice: BaseLayerChoice;
  hosted: boolean;
  labeled?: boolean;
  onToggle: (key: BaseGroup | "metroStationNames", on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [themePref, setThemePref] = useThemePreference();
  const root = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Close on a press anywhere outside the control or on Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) {
        markDismissTap();
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className={hosted ? "map-layers map-layers--hosted" : "map-layers"}>
      <button
        ref={buttonRef}
        type="button"
        className="map-layers__button"
        aria-expanded={open}
        aria-controls="map-layers-panel"
        aria-label="地圖圖層"
        title="地圖圖層"
        onClick={() => setOpen((o) => !o)}
      >
        <Layers aria-hidden />
        {labeled && (
          <span className="map-capsule__label" aria-hidden="true">
            地圖圖層
          </span>
        )}
      </button>
      {open && (
        <div id="map-layers-panel" className="map-layers__panel" role="group" aria-label="底圖圖層">
          <div className="map-layers__theme-row">
            <span className="map-layers__theme-label">外觀主題</span>
            <div className="map-layers__theme-seg" role="group" aria-label="外觀主題">
              {(
                [
                  { id: "light", label: "淺色" },
                  { id: "dark", label: "深色" },
                  { id: "system", label: "自動" },
                ] as { id: ThemePreference; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={themePref === item.id}
                  onClick={() => setThemePref(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {BASE_GROUPS.filter((g) => g.key !== "metro").map((g) => (
            <label key={g.key} className="map-layers__item">
              <input type="checkbox" checked={choice[g.key]} onChange={(e) => onToggle(g.key, e.target.checked)} />
              {g.label}
            </label>
          ))}
          <div className="map-layers__nest">
            <label className="map-layers__item">
              <input type="checkbox" checked={choice.metro} onChange={(e) => onToggle("metro", e.target.checked)} />
              捷運
            </label>
            <label
              className={
                choice.metro
                  ? "map-layers__item map-layers__item--child"
                  : "map-layers__item map-layers__item--child is-disabled"
              }
            >
              <input
                type="checkbox"
                checked={choice.metro && choice.metroStationNames}
                disabled={!choice.metro}
                onChange={(e) => onToggle("metroStationNames", e.target.checked)}
              />
              站名
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
