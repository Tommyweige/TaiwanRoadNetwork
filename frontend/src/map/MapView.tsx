import { MapLibreOverlay } from "@deck.gl/maplibre";
import type { Layer, PickingInfo } from "@deck.gl/core";
import type { StyleSpecification } from "maplibre-gl";
import { maplibregl } from "./maplibreSetup";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef } from "react";
import type { Player } from "../animation/player";
import type { Friend } from "../components/friends";
import { formatMeters } from "../components/format";
import type { NearbyPlace, SolveOk } from "../types/api";
import { FriendMarkers } from "./friendMarkers";
import { buildLayers, type PreparedRun, type SceneInput } from "./layers";
import { TAIWAN_CENTER, TAIWAN_ZOOM, osmStyle } from "./style";

export interface MapRun {
  result: SolveOk;
  prepared: PreparedRun;
  player: Player;
  /** Label on the end marker; undefined shows 「集合點」. */
  endLabel?: string;
}

interface Props {
  /** Draggable markers to show (friends, or route endpoints). */
  markers: Friend[];
  run: MapRun | null;
  onMapClick: (lng: number, lat: number) => void;
  onMoveMarker: (id: string, lng: number, lat: number) => void;
  /** Basemap style used when the map is created; defaults to the plain OSM raster style. */
  mapStyle?: StyleSpecification;
  /** Replaces buildLayers; `animating: true` asks for another redraw on the next frame. */
  layerBuilder?: LayerBuilder;
}

export type LayerBuilder = (input: SceneInput) => { layers: Layer[]; animating?: boolean };

function placeText(p: NearbyPlace): string {
  return `${p.name}（${p.category}，${formatMeters(p.distance_m)}）`;
}

export default function MapView({ markers, run, onMapClick, onMoveMarker, mapStyle, layerBuilder }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const markersRef = useRef<FriendMarkers | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const clickRef = useRef(onMapClick);
  clickRef.current = onMapClick;
  const builderRef = useRef(layerBuilder);
  builderRef.current = layerBuilder;

  // Create the map once.
  useEffect(() => {
    if (!container.current) return;
    const map = new maplibregl.Map({
      container: container.current,
      style: mapStyle ?? osmStyle,
      center: TAIWAN_CENTER,
      zoom: TAIWAN_ZOOM,
      attributionControl: { compact: false },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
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
    let raf = 0;
    const draw = () => {
      raf = 0;
      const input: SceneInput = {
        run: prepared,
        result,
        stepOf: (id) => player.currentStep(id),
        finished: player.status === "finished",
        endLabel: run.endLabel,
      };
      const builder = builderRef.current;
      if (!builder) {
        overlay.setProps({ layers: buildLayers(input) });
        return;
      }
      const out = builder(input);
      overlay.setProps({ layers: out.layers });
      if (out.animating) raf = requestAnimationFrame(draw);
    };
    draw();
    const [minLon, minLat, maxLon, maxLat] = result.region_bbox;
    mapRef.current?.fitBounds(
      [
        [minLon, minLat],
        [maxLon, maxLat],
      ],
      { padding: 40, maxZoom: 16, duration: 600 },
    );
    const unsubscribe = player.subscribe(() => {
      if (raf !== 0) cancelAnimationFrame(raf);
      draw();
    });
    return () => {
      unsubscribe();
      if (raf !== 0) cancelAnimationFrame(raf);
    };
  }, [run]);

  return <div ref={container} className="map" />;
}
