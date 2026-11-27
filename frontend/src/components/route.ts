import type { Friend } from "./friends";
import type { RouteOk, RouteRequest, SolveOk } from "../types/api";

export const SOURCE_ID = "route-source";
export const TARGET_ID = "route-target";
/** Start marker and route line (matches the backend route colour). */
export const ROUTE_COLOR = "#7048e8";
/** End marker. */
export const TARGET_COLOR = "#212529";
export const ENDPOINTS_FULL_MESSAGE = "起點和終點都放好了；要換位置請拖曳標記，或按「清除」";

/** Must equal the backend playback friendId so the player can key by it. */
const PLAYBACK_SOURCE_ID = "source";

export interface Point {
  lng: number;
  lat: number;
}

export interface Endpoints {
  source: Point | null;
  target: Point | null;
}

export const EMPTY_ENDPOINTS: Endpoints = { source: null, target: null };

export type PlaceResult = { ok: true; endpoints: Endpoints } | { ok: false; message: string };

/** First click sets the source, second the target; once both are set, returns ENDPOINTS_FULL_MESSAGE. */
export function placeEndpoint(e: Endpoints, lng: number, lat: number): PlaceResult {
  if (e.source === null) return { ok: true, endpoints: { ...e, source: { lng, lat } } };
  if (e.target === null) return { ok: true, endpoints: { ...e, target: { lng, lat } } };
  return { ok: false, message: ENDPOINTS_FULL_MESSAGE };
}

/** id is SOURCE_ID or TARGET_ID; an unknown id leaves the endpoints unchanged. */
export function moveEndpoint(e: Endpoints, id: string, lng: number, lat: number): Endpoints {
  if (id === SOURCE_ID) return { ...e, source: { lng, lat } };
  if (id === TARGET_ID) return { ...e, target: { lng, lat } };
  return e;
}

/** Map markers, source then target, only those that are set. */
export function endpointMarkers(e: Endpoints): Friend[] {
  const markers: Friend[] = [];
  if (e.source) markers.push({ id: SOURCE_ID, slot: 0, name: "起點", color: ROUTE_COLOR, ...e.source });
  if (e.target) markers.push({ id: TARGET_ID, slot: 1, name: "終點", color: TARGET_COLOR, ...e.target });
  return markers;
}

/** null unless both endpoints are set. */
export function toRouteRequest(e: Endpoints): RouteRequest | null {
  if (!e.source || !e.target) return null;
  return {
    source: { lat: e.source.lat, lng: e.source.lng },
    target: { lat: e.target.lat, lng: e.target.lng },
  };
}

/** Adapts a route result to the SolveOk shape the map layers and FriendStats already use:
 *  one friend 「起點」 carrying the route, the target as the result marker. */
export function routeToSolveView(res: RouteOk): SolveOk {
  return {
    status: "ok",
    run_id: res.run_id,
    objective: "min_sum",
    region_bbox: res.region_bbox,
    meeting: {
      node_id: -1,
      lon: res.target.snapped_lon,
      lat: res.target.snapped_lat,
      county: null,
      district: null,
    },
    total_distance_m: res.distance_m,
    max_distance_m: res.distance_m,
    tie_note: "",
    friends: [
      {
        friend_id: PLAYBACK_SOURCE_ID,
        name: "起點",
        color: ROUTE_COLOR,
        snapped_lon: res.source.snapped_lon,
        snapped_lat: res.source.snapped_lat,
        snap_distance_m: res.source.snap_distance_m,
        distance_m: res.distance_m,
        path: res.path,
        visited_nodes: res.visited_nodes,
        explored_edges: res.explored_edges,
        execution_time_ms: res.execution_time_ms,
      },
    ],
    nearby_places: [],
    notes: res.notes,
  };
}
