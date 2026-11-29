import type { Friend } from "./friends";
import type { RouteOk, RouteRequest, SolveOk } from "../types/api";

export const SOURCE_ID = "route-source";
export const TARGET_ID = "route-target";
/** Start marker and route line (matches the backend route colour). */
export const ROUTE_COLOR = "#00E5FF";
/** End marker. */
export const TARGET_COLOR = "#F1F3F5";
export const ENDPOINTS_FULL_MESSAGE = "起點和終點都放好了；要換位置請拖曳標記，或按「清除」";

/** Must equal the backend playback friendId so the player can key by it. */
const PLAYBACK_SOURCE_ID = "source";

export interface Point {
  lng: number;
  lat: number;
  name?: string;
}

export interface Endpoints {
  source: Point | null;
  target: Point | null;
}

export const EMPTY_ENDPOINTS: Endpoints = { source: null, target: null };

export type PlaceResult = { ok: true; endpoints: Endpoints } | { ok: false; message: string };

/** Omit `name` when it was not given, so a map click stays unnamed. */
function pointAt(lng: number, lat: number, name?: string): Point {
  if (name === undefined) return { lng, lat };
  return { lng, lat, name };
}

/** First click sets the source, second the target; once both are set, returns ENDPOINTS_FULL_MESSAGE. */
export function placeEndpoint(e: Endpoints, lng: number, lat: number, name?: string): PlaceResult {
  const point = pointAt(lng, lat, name);
  if (e.source === null) return { ok: true, endpoints: { ...e, source: point } };
  if (e.target === null) return { ok: true, endpoints: { ...e, target: point } };
  return { ok: false, message: ENDPOINTS_FULL_MESSAGE };
}

/** Replace the target. The source is left as it was. A missing name leaves the new target unnamed. */
export function replaceTarget(e: Endpoints, lng: number, lat: number, name?: string): Endpoints {
  return { ...e, target: pointAt(lng, lat, name) };
}

/** Set one end, replacing it when that end is already set. The other end is left as it was. */
export function setEndpoint(
  e: Endpoints,
  end: "source" | "target",
  lng: number,
  lat: number,
  name?: string,
): Endpoints {
  return { ...e, [end]: pointAt(lng, lat, name) };
}

/** Exchange start and end. Each point keeps the name it already has. */
export function swapEndpoints(e: Endpoints): Endpoints {
  return { source: e.target, target: e.source };
}

/** id is SOURCE_ID or TARGET_ID; an unknown id leaves the endpoints unchanged. The moved point keeps its name. */
export function moveEndpoint(e: Endpoints, id: string, lng: number, lat: number): Endpoints {
  if (id === SOURCE_ID) return { ...e, source: pointAt(lng, lat, e.source?.name) };
  if (id === TARGET_ID) return { ...e, target: pointAt(lng, lat, e.target?.name) };
  return e;
}

/** The searched name, or `fallback` (起點 / 終點) when the point was placed without one. */
export function endpointName(p: Point | null, fallback: string): string {
  return p?.name ?? fallback;
}

/** Map markers, source then target, only those that are set. */
export function endpointMarkers(e: Endpoints): Friend[] {
  const markers: Friend[] = [];
  if (e.source) {
    markers.push({
      id: SOURCE_ID,
      slot: 0,
      name: endpointName(e.source, "起點"),
      color: ROUTE_COLOR,
      lng: e.source.lng,
      lat: e.source.lat,
    });
  }
  if (e.target) {
    markers.push({
      id: TARGET_ID,
      slot: 1,
      name: endpointName(e.target, "終點"),
      color: TARGET_COLOR,
      lng: e.target.lng,
      lat: e.target.lat,
    });
  }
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
