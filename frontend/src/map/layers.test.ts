import { describe, expect, it } from "vitest";
import type { SolveOk } from "../types/api";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { buildLayers, prepareRun } from "./layers";

// 3 nodes, 2 edges: e0 = 0->1, e1 = 1->2
const roads: Roads = {
  nodeLon: Float64Array.from([0, 1, 2]),
  nodeLat: Float64Array.from([0, 0, 0]),
  edgeFrom: Int32Array.from([0, 1]),
  edgeTo: Int32Array.from([1, 2]),
  coordOffsets: Uint32Array.from([0, 2, 4]),
  coords: Float64Array.from([0, 0, 1, 0, 1, 0, 2, 0]),
};

function playback(friendId: string, color: string, source: number, other: number, edge: number): FriendPlayback {
  return {
    friendId,
    color,
    stepCount: 2,
    settleNode: Int32Array.from([source, other]),
    settleStep: Int32Array.from([1, 2]),
    settleDist: Float64Array.from([0, 1]),
    settlePredEdge: Int32Array.from([-1, edge]),
    discoverNode: Int32Array.from([source, other]),
    discoverStep: Int32Array.from([0, 1]),
  };
}

const run = prepareRun(roads, [playback("a", "#ff0000", 0, 1, 0), playback("b", "#0000ff", 2, 1, 1)]);

const result: SolveOk = {
  status: "ok",
  run_id: "r1",
  objective: "min_sum",
  region_bbox: [0, 0, 2, 0],
  meeting: { node_id: 1, lon: 1, lat: 0, county: null, district: null },
  total_distance_m: 2,
  max_distance_m: 1,
  tie_note: "",
  friends: ["a", "b"].map((id, i) => ({
    friend_id: id,
    name: id,
    color: i === 0 ? "#ff0000" : "#0000ff",
    snapped_lon: i * 2,
    snapped_lat: 0,
    snap_distance_m: 0,
    distance_m: 1,
    path: [
      [i * 2, 0],
      [1, 0],
    ],
    visited_nodes: 2,
    explored_edges: 1,
    execution_time_ms: 1,
  })),
  nearby_places: [{ place_id: 1, name: "店", category: "餐廳", lon: 1, lat: 0.001, distance_m: 100 }],
  notes: [],
};

function layers(finished: boolean) {
  return buildLayers({ run, result, stepOf: () => 1, finished });
}

describe("buildLayers order", () => {
  it("draws roads, then every tree, then every frontier while playing, with no result layers", () => {
    expect(layers(false).map((l) => l.id)).toEqual(["roads", "tree-a", "tree-b", "frontier-a", "frontier-b"]);
  });

  it("draws paths with a white outline, places and the meeting point above all search layers when finished", () => {
    expect(layers(true).map((l) => l.id)).toEqual([
      "roads",
      "tree-a",
      "tree-b",
      "frontier-a",
      "frontier-b",
      "final-paths-outline",
      "final-paths",
      "places",
      "place-labels",
      "meeting",
      "meeting-label",
    ]);
  });

  it("gives the path outline a wider white stroke than the path", () => {
    const all = layers(true);
    const outline = all.find((l) => l.id === "final-paths-outline")!;
    const path = all.find((l) => l.id === "final-paths")!;
    expect(outline.props).toMatchObject({ getColor: [255, 255, 255, 255], widthUnits: "pixels", capRounded: true, jointRounded: true });
    const width = (l: typeof outline) => (l.props as unknown as { getWidth: number }).getWidth;
    expect(width(outline)).toBeGreaterThan(width(path));
  });
});

describe("buildLayers tree opacity", () => {
  it("dims settled roads once the run has finished", () => {
    for (const l of layers(true).filter((l) => l.id.startsWith("tree-"))) expect(l.props.opacity).toBe(0.35);
  });

  it("keeps settled roads fully opaque while playing", () => {
    for (const l of layers(false).filter((l) => l.id.startsWith("tree-"))) expect(l.props.opacity).toBe(1);
  });
});

describe("buildLayers end label", () => {
  const labelText = (endLabel?: string) => {
    const label = buildLayers({ run, result, stepOf: () => 1, finished: true, endLabel }).find((l) => l.id === "meeting-label")!;
    return (label.props as unknown as { getText: (d: unknown) => string }).getText(result.meeting);
  };

  it("labels the end point 集合點 by default", () => {
    expect(labelText()).toBe("集合點");
  });

  it("labels the end point with the given endLabel", () => {
    expect(labelText("終點")).toBe("終點");
  });
});
