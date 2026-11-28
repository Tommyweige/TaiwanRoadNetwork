import { MapLibreOverlay } from "@deck.gl/maplibre";
import type { PickingInfo } from "@deck.gl/core";
import { Layers, Locate } from "lucide-react";
import { createPortal } from "react-dom";
import { maplibregl } from "./maplibreSetup";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Player } from "../animation/player";
import type { Friend } from "../components/friends";
import { formatMeters } from "../components/format";
import type { NearbyPlace, SolveOk, ViewBox } from "../types/api";
import { FriendMarkers } from "./friendMarkers";
import { buildLayers, type PreparedRun } from "./layers";
import { routeBounds } from "./routeGeometry";
import {
  BASE_GROUPS,
  layerVisibility,
  loadChoice,
  saveChoice,
  type BaseGroup,
  type BaseLayerChoice,
} from "./baseLayers";
import "./mapLayers.css";
import { BASE_STYLE_URL, TAIWAN_CENTER, TAIWAN_ZOOM } from "./style";

export interface MapRun {
  result: SolveOk;
  prepared: PreparedRun;
  player: Player;
  /** Title on the meeting pin; undefined shows meetingTitle(result). */
  endLabel?: string;
}

interface Props {
  /** Draggable markers to show (friends, or route endpoints). */
  markers: Friend[];
  run: MapRun | null;
  onMapClick: (lng: number, lat: number) => void;
  onMoveMarker: (id: string, lng: number, lat: number) => void;
  /** Padding for fitting a run's region, so overlapping UI (sheet, card) doesn't hide it. */
  fitPadding?: FitPadding;
  /** Result whose names label the routes (e.g. after a rename); defaults to run.result. */
  labelResult?: SolveOk;
  /** The map flies here whenever `seq` changes (e.g. after a search pick). */
  focus?: MapFocus | null;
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
  /** Apple-style chrome for map controls. Omit to keep the current controls. */
  chrome?: "a" | "b" | "c" | null;
  /** When set, the layer button renders into this node (variant b search capsule). */
  layersHost?: HTMLElement | null;
}

export interface MapFocus {
  lng: number;
  lat: number;
  seq: number;
}

export interface FitPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const DEFAULT_FIT_PADDING = 40;

/** Duration of the route draw-on once the search finishes. */
const REVEAL_MS = 1500;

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
  const west = clamp(bounds.getWest(), 100, 140);
  const south = clamp(bounds.getSouth(), 10, 35);
  const east = clamp(bounds.getEast(), 100, 140);
  const north = clamp(bounds.getNorth(), 10, 35);
  if (west >= east || south >= north) return null;
  return [west, south, east, north];
}

/** Label expression: the local (Chinese) name only, Latin name as a fallback. */
const LOCAL_NAME: maplibregl.ExpressionSpecification = ["coalesce", ["get", "name"], ["get", "name:latin"]];

/** Show local names on every text label of the freshly loaded style. */
function applyLocalNames(map: maplibregl.Map): void {
  for (const layer of map.getStyle().layers) {
    if (layer.type === "symbol" && layer.layout?.["text-field"] !== undefined) {
      map.setLayoutProperty(layer.id, "text-field", LOCAL_NAME);
    }
  }
}

function applyChoice(map: maplibregl.Map, choice: BaseLayerChoice): void {
  const ids = map.getStyle().layers.map((l) => l.id);
  for (const [id, v] of Object.entries(layerVisibility(ids, choice))) {
    map.setLayoutProperty(id, "visibility", v);
  }
}

function placeText(p: NearbyPlace): string {
  return `${p.name}（${p.category}，${formatMeters(p.distance_m)}）`;
}

export default function MapView({
  markers,
  run,
  onMapClick,
  onMoveMarker,
  fitPadding,
  labelResult,
  focus,
  pending,
  pendingLabel,
  onConfirmPending,
  onCancelPending,
  viewboxRef,
  markerWarnings,
  chrome = null,
  layersHost = null,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const markersRef = useRef<FriendMarkers | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const pendingPopupRef = useRef<maplibregl.Popup | null>(null);
  const clickRef = useRef(onMapClick);
  clickRef.current = onMapClick;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const confirmRef = useRef(onConfirmPending);
  confirmRef.current = onConfirmPending;
  const cancelRef = useRef(onCancelPending);
  cancelRef.current = onCancelPending;
  /** Set while a close is caused by confirm or by `pending` becoming null, so that close does not cancel. */
  const ignoreCloseRef = useRef(false);
  // Read when a run is fitted; a layout change alone doesn't refit.
  const fitPaddingRef = useRef(fitPadding);
  fitPaddingRef.current = fitPadding;
  const chromeRef = useRef(chrome);
  chromeRef.current = chrome;
  // Read on every draw, so a rename relabels the routes without restarting the run.
  const labelResultRef = useRef(labelResult);
  labelResultRef.current = labelResult;
  /** Redraws the current run's frame; null when there is no run. */
  const drawRef = useRef<(() => void) | null>(null);
  const [choice, setChoice] = useState<BaseLayerChoice>(() => loadChoice());
  const choiceRef = useRef(choice);
  choiceRef.current = choice;
  /** Set once the style's layers exist. Not isStyleLoaded(): that stays false while tiles load, which would drop toggles. */
  const styleReadyRef = useRef(false);

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    ignoreCloseRef.current = false;
    const map = new maplibregl.Map({
      container: container.current,
      style: BASE_STYLE_URL,
      center: TAIWAN_CENTER,
      zoom: TAIWAN_ZOOM,
      attributionControl: chromeRef.current != null ? { compact: true } : { compact: false },
    });
    map.on("style.load", () => {
      styleReadyRef.current = true;
      applyLocalNames(map);
      applyChoice(map, choiceRef.current);
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    if (chromeRef.current != null) {
      map.getContainer().querySelector(".maplibregl-ctrl-zoom-in")?.setAttribute("aria-label", "放大");
      map.getContainer().querySelector(".maplibregl-ctrl-zoom-out")?.setAttribute("aria-label", "縮小");
      map.getContainer().querySelector(".maplibregl-ctrl-attrib-button")?.setAttribute("aria-label", "地圖出處");
      // Compact attribution is born expanded. Keep it a round button until the user opens it.
      const collapseAttrib = () => {
        map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      };
      collapseAttrib();
      map.on("resize", collapseAttrib);
      map.on("styledata", collapseAttrib);
      map.getContainer()
        .querySelector(".maplibregl-ctrl-attrib-button")
        ?.addEventListener(
          "click",
          () => {
            map.off("resize", collapseAttrib);
            map.off("styledata", collapseAttrib);
          },
          { capture: true },
        );
    }
    const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, offset: 12 });
    const pendingPopup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, offset: 12 });
    pendingPopup.on("close", () => {
      if (ignoreCloseRef.current) return;
      cancelRef.current?.();
    });
    const overlay = new MapLibreOverlay({
      interleaved: false,
      layers: [],
      getTooltip: (info: PickingInfo) =>
        info.layer?.id === "places" && info.object ? { text: placeText(info.object as NearbyPlace) } : null,
      onClick: (info: PickingInfo) => {
        if (pendingRef.current != null) return;
        if (info.layer?.id === "places" && info.object) {
          const p = info.object as NearbyPlace;
          popup.setLngLat([p.lon, p.lat]).setText(placeText(p)).addTo(map);
        }
      },
    });
    map.addControl(overlay);
    map.on("click", (e: maplibregl.MapMouseEvent) => {
      if (pendingRef.current != null) {
        cancelRef.current?.();
        return;
      }
      const picked = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 4 });
      if (picked?.layer?.id === "places") return;
      clickRef.current(e.lngLat.lng, e.lngLat.lat);
    });
    mapRef.current = map;
    overlayRef.current = overlay;
    popupRef.current = popup;
    pendingPopupRef.current = pendingPopup;
    markersRef.current = new FriendMarkers(map, onMoveMarker);
    if (viewboxRef) viewboxRef.current = () => currentViewbox(mapRef.current);
    return () => {
      if (viewboxRef) viewboxRef.current = null;
      ignoreCloseRef.current = true;
      markersRef.current?.destroy();
      markersRef.current = null;
      overlayRef.current = null;
      popupRef.current = null;
      pendingPopupRef.current = null;
      mapRef.current = null;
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

  // Fly to a new focus point; keyed on seq only, so re-renders with the same focus don't move the map.
  const focusRef = useRef(focus);
  focusRef.current = focus;
  useEffect(() => {
    const map = mapRef.current;
    const f = focusRef.current;
    if (!map || !f) return;
    const duration =
      chromeRef.current != null && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800;
    map.flyTo({ center: [f.lng, f.lat], zoom: Math.max(map.getZoom(), 14), duration });
  }, [focus?.seq]);

  // Remember the base-layer choice and apply it (style.load applies it on first load).
  useEffect(() => {
    saveChoice(choice);
    const map = mapRef.current;
    if (map && styleReadyRef.current) applyChoice(map, choice);
  }, [choice]);

  useEffect(() => {
    markersRef.current?.setMoveHandler(onMoveMarker);
  }, [onMoveMarker]);

  useEffect(() => {
    markersRef.current?.sync(markers, markerWarnings ?? {});
  }, [markers, markerWarnings]);

  // Redraw deck layers on every player change (each frame while playing).
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    popupRef.current?.remove();
    if (!run) {
      overlay.setProps({ layers: [] });
      return;
    }
    const { player, prepared, result } = run;
    // Route draw-on progress: runs 0 -> 1 once the player finishes, back to 0 when it leaves finished.
    let reveal = 0;
    let revealStart: number | null = null;
    let frame = 0;
    const render = () =>
      overlay.setProps({
        layers: buildLayers({
          run: prepared,
          result: labelResultRef.current ?? result,
          stepOf: (id) => player.currentStep(id),
          finished: player.status === "finished",
          reveal,
          endLabel: run.endLabel,
        }),
      });
    const tick = (now: number) => {
      revealStart ??= now;
      reveal = easeOutCubic(Math.min(1, (now - revealStart) / REVEAL_MS));
      render();
      frame = reveal < 1 ? requestAnimationFrame(tick) : 0;
    };
    const cancelReveal = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      revealStart = null;
      reveal = 0;
    };
    const fitTo = ([minLon, minLat, maxLon, maxLat]: [number, number, number, number], duration: number) =>
      mapRef.current?.fitBounds(
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        {
          padding: fitPaddingRef.current ?? DEFAULT_FIT_PADDING,
          maxZoom: 16,
          duration:
            chromeRef.current != null && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : duration,
        },
      );
    const draw = () => {
      if (player.status !== "finished") cancelReveal();
      else if (reveal < 1 && !frame) {
        frame = requestAnimationFrame(tick);
        // The search covered the whole region; the result is the routes, so frame those as they draw on.
        if (reveal === 0) fitTo(routeBounds(result), 1200);
      }
      render();
    };
    // Region first, so a run that is already finished still ends framed on its routes.
    fitTo(result.region_bbox, 600);
    draw();
    const unsubscribe = player.subscribe(draw);
    drawRef.current = draw;
    return () => {
      drawRef.current = null;
      unsubscribe();
      cancelReveal();
    };
  }, [run]);

  // New labels: redraw the current frame (no refit, reveal keeps going).
  useEffect(() => {
    drawRef.current?.();
  }, [labelResult]);

  const chromeClass = [
    "map-wrap",
    chrome ? `map-wrap--chrome map-wrap--chrome-${chrome}` : "",
    layersHost ? "map-wrap--layers-hosted" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const layers = (
    <BaseLayerControl
      choice={choice}
      onToggle={(key, on) => setChoice((c) => ({ ...c, [key]: on }))}
      icon={chrome != null}
      hosted={layersHost != null}
    />
  );
  const locate = () => {
    const map = mapRef.current;
    if (!map || markers.length === 0) return;
    const bounds = new maplibregl.LngLatBounds();
    for (const marker of markers) bounds.extend([marker.lng, marker.lat]);
    map.fitBounds(bounds, {
      padding: fitPaddingRef.current ?? DEFAULT_FIT_PADDING,
      maxZoom: 15,
      duration: chrome != null && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600,
    });
  };

  return (
    <div className={chromeClass}>
      <div ref={container} className="map" />
      {layersHost ? createPortal(layers, layersHost) : layers}
      {chrome != null && (
        <button
          type="button"
          className="map-locate"
          aria-label="對準標記"
          disabled={markers.length === 0}
          onClick={locate}
        >
          <Locate size={20} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** 「地圖」 button with a checklist of base-map layer groups. */
function BaseLayerControl({
  choice,
  onToggle,
  icon = false,
  hosted = false,
}: {
  choice: BaseLayerChoice;
  onToggle: (key: BaseGroup, on: boolean) => void;
  icon?: boolean;
  hosted?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // Close on a press anywhere outside the control.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <div ref={root} className={hosted ? "map-layers map-layers--hosted" : "map-layers"}>
      <button
        type="button"
        className={icon ? "map-layers__button map-layers__button--icon" : "map-layers__button"}
        aria-expanded={open}
        aria-controls="map-layers-panel"
        aria-label={icon ? "圖層" : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {icon ? <Layers size={20} aria-hidden /> : "地圖"}
      </button>
      {open && (
        <div id="map-layers-panel" className="map-layers__panel" role="group" aria-label="底圖圖層">
          {BASE_GROUPS.map((g) => (
            <label key={g.key} className="map-layers__item">
              <input type="checkbox" checked={choice[g.key]} onChange={(e) => onToggle(g.key, e.target.checked)} />
              {g.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
