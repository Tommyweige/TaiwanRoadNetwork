import { describe, expect, it } from "vitest";
import {
  EMPTY_ENDPOINTS,
  ENDPOINTS_FULL_MESSAGE,
  ROUTE_COLOR,
  SOURCE_ID,
  TARGET_COLOR,
  TARGET_ID,
  endpointMarkers,
  endpointName,
  moveEndpoint,
  placeEndpoint,
  replaceTarget,
  routeToSolveView,
  swapEndpoints,
  toRouteRequest,
} from "./route";
import type { Endpoints } from "./route";
import type { RouteOk } from "../types/api";

function place(e: Endpoints, lng: number, lat: number, name?: string): Endpoints {
  const r = placeEndpoint(e, lng, lat, name);
  if (!r.ok) throw new Error("unexpected full");
  return r.endpoints;
}

const BOTH: Endpoints = { source: { lng: 121.5, lat: 25.0 }, target: { lng: 121.6, lat: 25.1 } };

describe("placeEndpoint", () => {
  it("starts empty", () => {
    expect(EMPTY_ENDPOINTS).toEqual({ source: null, target: null });
  });

  it("first click sets the source", () => {
    expect(place(EMPTY_ENDPOINTS, 121.5, 25.0)).toEqual({ source: { lng: 121.5, lat: 25.0 }, target: null });
  });

  it("second click sets the target", () => {
    const one = place(EMPTY_ENDPOINTS, 121.5, 25.0);
    expect(place(one, 121.6, 25.1)).toEqual(BOTH);
  });

  it("third click returns the message and leaves state unchanged", () => {
    const snapshot = JSON.parse(JSON.stringify(BOTH));
    const r = placeEndpoint(BOTH, 121.7, 25.2);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe(ENDPOINTS_FULL_MESSAGE);
    expect(BOTH).toEqual(snapshot);
  });

  it("fills the source if only the source is missing", () => {
    const e: Endpoints = { source: null, target: { lng: 121.6, lat: 25.1 } };
    expect(place(e, 121.5, 25.0)).toEqual(BOTH);
  });

  it("does not mutate the input", () => {
    const e: Endpoints = { source: null, target: null };
    place(e, 121.5, 25.0);
    expect(e).toEqual({ source: null, target: null });
  });

  it("stores a searched name and omits the key when none is given", () => {
    expect(place(EMPTY_ENDPOINTS, 121.5, 25.0, "台北車站")).toEqual({
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: null,
    });
    const sourceOnly = place(EMPTY_ENDPOINTS, 121.5, 25.0);
    expect(place(sourceOnly, 121.6, 25.1, "台北101")).toEqual({
      source: { lng: 121.5, lat: 25.0 },
      target: { lng: 121.6, lat: 25.1, name: "台北101" },
    });
    expect(sourceOnly.source).not.toHaveProperty("name");
  });

  it("still refuses a placement once both endpoints exist, even with a name", () => {
    const r = placeEndpoint(BOTH, 121.7, 25.2, "西門");
    expect(r).toEqual({ ok: false, message: ENDPOINTS_FULL_MESSAGE });
    expect(BOTH).toEqual({ source: { lng: 121.5, lat: 25.0 }, target: { lng: 121.6, lat: 25.1 } });
  });
});

describe("moveEndpoint", () => {
  it("moves the source", () => {
    expect(moveEndpoint(BOTH, SOURCE_ID, 120, 23)).toEqual({ source: { lng: 120, lat: 23 }, target: BOTH.target });
  });

  it("moves the target", () => {
    expect(moveEndpoint(BOTH, TARGET_ID, 120, 23)).toEqual({ source: BOTH.source, target: { lng: 120, lat: 23 } });
  });

  it("ignores an unknown id", () => {
    expect(moveEndpoint(BOTH, "friend-1", 120, 23)).toEqual(BOTH);
  });

  it("keeps the moved point's name", () => {
    const named: Endpoints = {
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 121.6, lat: 25.1, name: "台北101" },
    };
    expect(moveEndpoint(named, SOURCE_ID, 120, 23)).toEqual({
      source: { lng: 120, lat: 23, name: "台北車站" },
      target: { lng: 121.6, lat: 25.1, name: "台北101" },
    });
    expect(moveEndpoint(named, TARGET_ID, 120.1, 23.1)).toEqual({
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 120.1, lat: 23.1, name: "台北101" },
    });
    expect(named).toEqual({
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 121.6, lat: 25.1, name: "台北101" },
    });
  });

  it("after clearing (back to EMPTY_ENDPOINTS) the next click sets the source again", () => {
    const cleared: Endpoints = EMPTY_ENDPOINTS;
    expect(placeEndpoint(BOTH, 1, 1).ok).toBe(false);
    expect(place(cleared, 121.5, 25.0)).toEqual({ source: { lng: 121.5, lat: 25.0 }, target: null });
  });
});

describe("endpointMarkers", () => {
  it("is empty when nothing is set", () => {
    expect(endpointMarkers(EMPTY_ENDPOINTS)).toEqual([]);
  });

  it("has only the source marker when one is set", () => {
    expect(endpointMarkers({ source: { lng: 121.5, lat: 25.0 }, target: null })).toEqual([
      { id: SOURCE_ID, slot: 0, name: "起點", color: ROUTE_COLOR, lng: 121.5, lat: 25.0 },
    ]);
  });

  it("has source then target when both are set", () => {
    expect(endpointMarkers(BOTH)).toEqual([
      { id: SOURCE_ID, slot: 0, name: "起點", color: ROUTE_COLOR, lng: 121.5, lat: 25.0 },
      { id: TARGET_ID, slot: 1, name: "終點", color: TARGET_COLOR, lng: 121.6, lat: 25.1 },
    ]);
  });

  it("has only the target marker when only the target is set", () => {
    expect(endpointMarkers({ source: null, target: { lng: 121.6, lat: 25.1 } }).map((m) => m.id)).toEqual([TARGET_ID]);
  });

  it("shows the stored place name, or 起點 and 終點 when the point has none", () => {
    expect(
      endpointMarkers({
        source: { lng: 121.5, lat: 25.0, name: "台北車站" },
        target: { lng: 121.6, lat: 25.1, name: "台北101" },
      }),
    ).toEqual([
      { id: SOURCE_ID, slot: 0, name: "台北車站", color: ROUTE_COLOR, lng: 121.5, lat: 25.0 },
      { id: TARGET_ID, slot: 1, name: "台北101", color: TARGET_COLOR, lng: 121.6, lat: 25.1 },
    ]);
  });
});

describe("endpointName", () => {
  it("uses the point name, or the fallback when the point or its name is missing", () => {
    expect(endpointName({ lng: 121.5, lat: 25.0, name: "台北車站" }, "起點")).toBe("台北車站");
    expect(endpointName({ lng: 121.5, lat: 25.0 }, "起點")).toBe("起點");
    expect(endpointName(null, "終點")).toBe("終點");
  });
});

describe("replaceTarget", () => {
  it("replaces the end point and leaves the start point as it was", () => {
    const named: Endpoints = {
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 121.6, lat: 25.1, name: "台北101" },
    };
    expect(replaceTarget(named, 121.7, 25.2, "西門")).toEqual({
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 121.7, lat: 25.2, name: "西門" },
    });
    expect(replaceTarget(named, 121.8, 25.3)).toEqual({
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 121.8, lat: 25.3 },
    });
    expect(replaceTarget(named, 121.8, 25.3).target).not.toHaveProperty("name");
    expect(named).toEqual({
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 121.6, lat: 25.1, name: "台北101" },
    });
  });
});

describe("swapEndpoints", () => {
  it("exchanges start and end, and each point keeps its name", () => {
    const named: Endpoints = {
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 121.6, lat: 25.1, name: "台北101" },
    };
    expect(swapEndpoints(named)).toEqual({
      source: { lng: 121.6, lat: 25.1, name: "台北101" },
      target: { lng: 121.5, lat: 25.0, name: "台北車站" },
    });
    expect(named).toEqual({
      source: { lng: 121.5, lat: 25.0, name: "台北車站" },
      target: { lng: 121.6, lat: 25.1, name: "台北101" },
    });
  });
});

describe("toRouteRequest", () => {
  it("is null unless both are set", () => {
    expect(toRouteRequest(EMPTY_ENDPOINTS)).toBeNull();
    expect(toRouteRequest({ source: { lng: 121.5, lat: 25.0 }, target: null })).toBeNull();
    expect(toRouteRequest({ source: null, target: { lng: 121.6, lat: 25.1 } })).toBeNull();
  });

  it("maps lat and lng without swapping", () => {
    expect(toRouteRequest(BOTH)).toEqual({
      source: { lat: 25.0, lng: 121.5 },
      target: { lat: 25.1, lng: 121.6 },
    });
  });
});

describe("routeToSolveView", () => {
  const res: RouteOk = {
    status: "ok",
    run_id: "run-42",
    kind: "route",
    region_bbox: [121.4, 24.9, 121.7, 25.2],
    source: { snapped_lon: 121.501, snapped_lat: 25.001, snap_distance_m: 12.5 },
    target: { snapped_lon: 121.602, snapped_lat: 25.102, snap_distance_m: 7.25 },
    distance_m: 15234.5,
    path: [
      [121.501, 25.001],
      [121.55, 25.05],
      [121.602, 25.102],
    ],
    visited_nodes: 321,
    explored_edges: 654,
    execution_time_ms: 3.75,
    notes: ["note a"],
  };

  it("adapts every field", () => {
    expect(routeToSolveView(res)).toEqual({
      status: "ok",
      run_id: "run-42",
      objective: "min_sum",
      region_bbox: [121.4, 24.9, 121.7, 25.2],
      meeting: { node_id: -1, lon: 121.602, lat: 25.102, county: null, district: null },
      total_distance_m: 15234.5,
      max_distance_m: 15234.5,
      tie_note: "",
      friends: [
        {
          friend_id: "source",
          name: "起點",
          color: ROUTE_COLOR,
          snapped_lon: 121.501,
          snapped_lat: 25.001,
          snap_distance_m: 12.5,
          distance_m: 15234.5,
          path: res.path,
          visited_nodes: 321,
          explored_edges: 654,
          execution_time_ms: 3.75,
        },
      ],
      nearby_places: [],
      notes: ["note a"],
    });
  });

  it("uses the playback friend id 'source'", () => {
    expect(routeToSolveView(res).friends[0]!.friend_id).toBe("source");
  });
});
