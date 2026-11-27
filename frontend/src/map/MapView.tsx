import { MapLibreOverlay } from "@deck.gl/maplibre";
import type { PickingInfo } from "@deck.gl/core";
import { maplibregl } from "./maplibreSetup";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import type { Player } from "../animation/player";
import type { Friend } from "../components/friends";
import { formatMeters } from "../components/format";
import type { NearbyPlace, SolveOk } from "../types/api";
import { FriendMarkers } from "./friendMarkers";
import { buildLayers, type PreparedRun } from "./layers";
import { routeBounds } from "./routeGeometry";
import { TAIWAN_CENTER, TAIWAN_ZOOM, osmStyle } from "./style";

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

function placeText(p: NearbyPlace): string {
  return `${p.name}（${p.category}，${formatMeters(p.distance_m)}）`;
}

export default function MapView({ markers, run, onMapClick, onMoveMarker, fitPadding, labelResult }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const markersRef = useRef<FriendMarkers | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const clickRef = useRef(onMapClick);
  clickRef.current = onMapClick;
  // Read when a run is fitted; a layout change alone doesn't refit.
  const fitPaddingRef = useRef(fitPadding);
  fitPaddingRef.current = fitPadding;
  // Read on every draw, so a rename relabels the routes without restarting the run.
  const labelResultRef = useRef(labelResult);
  labelResultRef.current = labelResult;
  /** Redraws the current run's frame; null when there is no run. */
  const drawRef = useRef<(() => void) | null>(null);

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: osmStyle,
      center: TAIWAN_CENTER,
      zoom: TAIWAN_ZOOM,
      attributionControl: { compact: false },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, offset: 12 });
    const overlay = new MapLibreOverlay({
      interleaved: false,
      layers: [],
      getTooltip: (info: PickingInfo) =>
        info.layer?.id === "places" && info.object ? { text: placeText(info.object as NearbyPlace) } : null,
      onClick: (info: PickingInfo) => {
        if (info.layer?.id === "places" && info.object) {
          const p = info.object as NearbyPlace;
          popup.setLngLat([p.lon, p.lat]).setText(placeText(p)).addTo(map);
        }
      },
    });
    map.addControl(overlay);
    map.on("click", (e: maplibregl.MapMouseEvent) => {
      const picked = overlay.pickObject({ x: e.point.x, y: e.point.y, radius: 4 });
      if (picked?.layer?.id === "places") return;
      clickRef.current(e.lngLat.lng, e.lngLat.lat);
    });
    mapRef.current = map;
    overlayRef.current = overlay;
    popupRef.current = popup;
    markersRef.current = new FriendMarkers(map, onMoveMarker);
    return () => {
      markersRef.current?.destroy();
      markersRef.current = null;
      overlayRef.current = null;
      mapRef.current = null;
      map.remove();
    };
    // Created once; onMoveMarker is kept current by the effect below.
  }, []);

  useEffect(() => {
    markersRef.current?.setMoveHandler(onMoveMarker);
  }, [onMoveMarker]);

  useEffect(() => {
    markersRef.current?.sync(markers);
  }, [markers]);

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
        { padding: fitPaddingRef.current ?? DEFAULT_FIT_PADDING, maxZoom: 16, duration },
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

  return <div ref={container} className="map" />;
}
