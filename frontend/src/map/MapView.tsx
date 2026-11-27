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
import { TAIWAN_CENTER, TAIWAN_ZOOM, osmStyle } from "./style";

export interface MapRun {
  result: SolveOk;
  prepared: PreparedRun;
  player: Player;
}

interface Props {
  friends: Friend[];
  run: MapRun | null;
  onAddFriend: (lng: number, lat: number) => void;
  onMoveFriend: (id: string, lng: number, lat: number) => void;
}

function placeText(p: NearbyPlace): string {
  return `${p.name}（${p.category}，${formatMeters(p.distance_m)}）`;
}

export default function MapView({ friends, run, onAddFriend, onMoveFriend }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const markersRef = useRef<FriendMarkers | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const addRef = useRef(onAddFriend);
  addRef.current = onAddFriend;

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
      addRef.current(e.lngLat.lng, e.lngLat.lat);
    });
    mapRef.current = map;
    overlayRef.current = overlay;
    popupRef.current = popup;
    markersRef.current = new FriendMarkers(map, onMoveFriend);
    return () => {
      markersRef.current?.destroy();
      markersRef.current = null;
      overlayRef.current = null;
      mapRef.current = null;
      map.remove();
    };
    // Created once; onMoveFriend is kept current by the effect below.
  }, []);

  useEffect(() => {
    markersRef.current?.setMoveHandler(onMoveFriend);
  }, [onMoveFriend]);

  useEffect(() => {
    markersRef.current?.sync(friends);
  }, [friends]);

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
    const draw = () =>
      overlay.setProps({
        layers: buildLayers({
          run: prepared,
          result,
          stepOf: (id) => player.currentStep(id),
          finished: player.status === "finished",
        }),
      });
    draw();
    const [minLon, minLat, maxLon, maxLat] = result.region_bbox;
    mapRef.current?.fitBounds(
      [
        [minLon, minLat],
        [maxLon, maxLat],
      ],
      { padding: 40, maxZoom: 16, duration: 600 },
    );
    return player.subscribe(draw);
  }, [run]);

  return <div ref={container} className="map" />;
}
