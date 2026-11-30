/** Pure camera planner: which move follows an event, and what to remember. */

export type LngLat = [number, number];
export type Bounds = [number, number, number, number]; // minLng, minLat, maxLng, maxLat

export type CameraEvent =
  | { type: "point-added"; source: "map" | "search" | "drag" }
  | { type: "tab-switched" } // to a tab with no result
  | { type: "compute-started" } // frame every point, even after the user has panned
  | { type: "room-entered" } // joined or rejoined (F5) a room: show everyone
  | { type: "result-ready"; bounds: Bounds }
  | { type: "viewport-resized" }
  | { type: "user-moved-map" };

export type CameraMove =
  | { kind: "none" }
  | { kind: "center"; center: LngLat; zoom: number; duration: number }
  | { kind: "fit"; bounds: Bounds; maxZoom: number; extraTop: number; duration: number };

export interface CameraMemory {
  userMoved: boolean;
  last: CameraMove | null; // last automatic non-"none" move
}

export interface CameraView {
  points: LngLat[]; // every point of the current tab
  zoom: number; // current map zoom
}

export const INITIAL_CAMERA_MEMORY: CameraMemory = { userMoved: false, last: null };

export const CENTER_ZOOM = 13;
export const POINTS_MAX_ZOOM = 14;
export const RESULT_MAX_ZOOM = 14;
export const FIT_DURATION_MS = 800;
/** Entering a room is a short, quick move to everyone in it. */
export const ROOM_FIT_DURATION_MS = 600;
export const PIN_TOP_PADDING = 40;

export function boundsOf(points: LngLat[]): Bounds {
  const first = points[0];
  if (first === undefined) throw new Error("boundsOf requires at least one point");
  let minLng = first[0];
  let minLat = first[1];
  let maxLng = first[0];
  let maxLat = first[1];
  for (const [lng, lat] of points) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLng, minLat, maxLng, maxLat];
}

function framePoints(points: LngLat[], zoom: number, duration = FIT_DURATION_MS): CameraMove {
  const [only] = points;
  if (only === undefined) return { kind: "none" };
  if (points.length === 1) {
    return {
      kind: "center",
      center: [only[0], only[1]],
      zoom: Math.max(zoom, CENTER_ZOOM),
      duration,
    };
  }
  return {
    kind: "fit",
    bounds: boundsOf(points),
    maxZoom: POINTS_MAX_ZOOM,
    extraTop: 0,
    duration,
  };
}

/** A non-none move is remembered and clears the user-moved flag. A none move leaves memory as it is. */
function settle(memory: CameraMemory, move: CameraMove): { move: CameraMove; memory: CameraMemory } {
  if (move.kind === "none") return { move, memory };
  return { move, memory: { userMoved: false, last: move } };
}

export function planCamera(
  memory: CameraMemory,
  event: CameraEvent,
  view: CameraView,
): { move: CameraMove; memory: CameraMemory } {
  switch (event.type) {
    case "point-added":
      if (event.source === "map" || event.source === "drag") {
        return { move: { kind: "none" }, memory };
      }
      return settle(memory, framePoints(view.points, view.zoom));
    case "tab-switched":
      return settle(memory, framePoints(view.points, view.zoom));
    case "compute-started":
      return settle(memory, framePoints(view.points, view.zoom));
    case "room-entered":
      return settle(memory, framePoints(view.points, view.zoom, ROOM_FIT_DURATION_MS));
    case "result-ready": {
      const [minLng, minLat, maxLng, maxLat] = event.bounds;
      return settle(memory, {
        kind: "fit",
        bounds: [minLng, minLat, maxLng, maxLat],
        maxZoom: RESULT_MAX_ZOOM,
        extraTop: PIN_TOP_PADDING,
        duration: FIT_DURATION_MS,
      });
    }
    case "viewport-resized": {
      const last = memory.last;
      if (memory.userMoved || last === null || last.kind === "none") {
        return { move: { kind: "none" }, memory };
      }
      return { move: { ...last, duration: 300 }, memory };
    }
    case "user-moved-map":
      return { move: { kind: "none" }, memory: { userMoved: true, last: memory.last } };
  }
}
