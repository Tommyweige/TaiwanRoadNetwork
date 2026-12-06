import { describe, expect, it } from "vitest";
import type { FriendPlayback } from "../types/playback";
import { TWIN_COPY, TWIN_KEPT, type Roads } from "../types/roads";
import {
  NEVER_STEP,
  buildFrontierPoints,
  buildRoadPaths,
  buildTreePaths,
  buildTwinFreeRoadPaths,
  frontierFilterRange,
  simplifyRoads,
  toOffsets,
  treeFilterRange,
} from "./binary";

// 4 nodes, 3 edges: e0 = 0->1 (2 pts), e1 = 1->2 (3 pts), e2 = 1->3 (2 pts)
const roads: Roads = {
  nodeLon: Float64Array.from([0, 1, 2, 1]),
  nodeLat: Float64Array.from([0, 0, 0, 1]),
  edgeFrom: Int32Array.from([0, 1, 1]),
  edgeTo: Int32Array.from([1, 2, 3]),
  coordOffsets: Uint32Array.from([0, 2, 5, 7]),
  coords: Float64Array.from([0, 0, 1, 0, 1, 0, 1.5, 0.1, 2, 0, 1, 0, 1, 1]),
};

// source 0 at step 1; step 2 settles 1 via e0; step 3 settles 3 via e2. Node 2 discovered, never settled.
const playback: FriendPlayback = {
  friendId: "a",
  color: "#ff0000",
  stepCount: 3,
  settleNode: Int32Array.from([0, 1, 3]),
  settleStep: Int32Array.from([1, 2, 3]),
  settleDist: Float64Array.from([0, 1, 2]),
  settlePredEdge: Int32Array.from([-1, 0, 2]),
  discoverNode: Int32Array.from([0, 1, 2, 3]),
  discoverStep: Int32Array.from([0, 1, 2, 2]),
};

describe("buildRoadPaths", () => {
  it("passes all coordinates through as positions with one start index per edge", () => {
    const p = buildRoadPaths(roads);
    expect(p.length).toBe(3);
    expect(Array.from(p.startIndices)).toEqual([0, 2, 5]);
    expect(p.positions).toBe(roads.coords);
  });
});

describe("buildTreePaths", () => {
  it("has one path per settled node with a predecessor edge", () => {
    const t = buildTreePaths(roads, playback);
    expect(t.length).toBe(2);
    expect(Array.from(t.startIndices)).toEqual([0, 2]);
    expect(t.positions.length).toBe((2 + 2) * 2);
  });

  it("maps each tree edge to that edge's coordinates", () => {
    const t = buildTreePaths(roads, playback);
    expect(Array.from(t.positions.slice(0, 4))).toEqual([0, 0, 1, 0]); // e0
    expect(Array.from(t.positions.slice(4, 8))).toEqual([1, 0, 1, 1]); // e2
  });

  it("gives every vertex of a tree path the settle step of its node", () => {
    const t = buildTreePaths(roads, playback);
    expect(t.filterValues).toBeInstanceOf(Float32Array);
    expect(Array.from(t.filterValues)).toEqual([2, 2, 3, 3]);
  });

  it("uses multi-point edges in full", () => {
    const pb: FriendPlayback = {
      ...playback,
      stepCount: 2,
      settleNode: Int32Array.from([0, 2]),
      settleStep: Int32Array.from([1, 2]),
      settleDist: Float64Array.from([0, 1]),
      settlePredEdge: Int32Array.from([-1, 1]),
    };
    const t = buildTreePaths(roads, pb);
    expect(Array.from(t.positions)).toEqual([1, 0, 1.5, 0.1, 2, 0]);
    expect(Array.from(t.filterValues)).toEqual([2, 2, 2]);
  });

  it("rejects a predecessor edge outside the edge list", () => {
    const pb: FriendPlayback = { ...playback, settlePredEdge: Int32Array.from([-1, 0, 9]) };
    expect(() => buildTreePaths(roads, pb)).toThrow();
  });
});

describe("buildFrontierPoints", () => {
  it("has one point per discovered node at the node position", () => {
    const f = buildFrontierPoints(roads, playback);
    expect(f.length).toBe(4);
    expect(Array.from(f.positions)).toEqual([0, 0, 1, 0, 2, 0, 1, 1]);
  });

  it("stores (discoverStep, settleStep) per point, NEVER_STEP when never settled", () => {
    const f = buildFrontierPoints(roads, playback);
    expect(f.filterValues).toBeInstanceOf(Float32Array);
    expect(Array.from(f.filterValues)).toEqual([0, 1, 1, 2, 2, NEVER_STEP, 2, 3]);
  });
});

describe("filter ranges", () => {
  it("tree shows edges settled up to the current step", () => {
    expect(treeFilterRange(5)).toEqual([0, 5]);
  });

  it("frontier shows discovered-but-not-yet-settled nodes", () => {
    const [disc, settle] = frontierFilterRange(2);
    const visible = (d: number, s: number) =>
      d >= disc[0] && d <= disc[1] && s >= settle[0] && s <= settle[1];
    expect(visible(2, 3)).toBe(true); // discovered at 2, settled at 3
    expect(visible(2, 2)).toBe(false); // already settled at 2
    expect(visible(3, 4)).toBe(false); // not yet discovered
    expect(visible(1, NEVER_STEP)).toBe(true);
  });
});

describe("simplifyRoads", () => {
  it("drops shape points within the tolerance and keeps every edge's end points", () => {
    const s = simplifyRoads(roads, 0.2);
    expect(Array.from(s.coordOffsets)).toEqual([0, 2, 4, 6]);
    expect(Array.from(s.coords)).toEqual([0, 0, 1, 0, 1, 0, 2, 0, 1, 0, 1, 1]);
    expect(s.edgeFrom).toBe(roads.edgeFrom);
    expect(s.nodeLon).toBe(roads.nodeLon);
  });

  it("keeps a bend wider than the tolerance", () => {
    const s = simplifyRoads(roads, 0.05);
    expect(Array.from(s.coords)).toEqual(Array.from(roads.coords));
  });

  it("is the identity at zero tolerance", () => {
    expect(simplifyRoads(roads, 0)).toBe(roads);
  });

  it("keeps tree edge ids valid", () => {
    const tree = buildTreePaths(simplifyRoads(roads, 0.2), playback);
    expect(Array.from(tree.positions)).toEqual([0, 0, 1, 0, 1, 0, 1, 1]);
    expect(Array.from(tree.filterValues)).toEqual([2, 2, 3, 3]);
  });
});

describe("buildTwinFreeRoadPaths", () => {
  it("leaves out twin copies and marks the edges that stand for two", () => {
    // e1 has a reversed copy at e2 (e2's own shape is irrelevant here)
    const p = buildTwinFreeRoadPaths(roads, Uint8Array.from([0, TWIN_KEPT, TWIN_COPY]));
    expect(p.length).toBe(2);
    expect(Array.from(p.startIndices)).toEqual([0, 2]);
    expect(Array.from(p.positions)).toEqual([0, 0, 1, 0, 1, 0, 1.5, 0.1, 2, 0]);
    expect(Array.from(p.doubled)).toEqual([0, 1]);
  });
});

describe("toOffsets", () => {
  it("subtracts the origin into 32-bit floats", () => {
    const out = toOffsets(Float64Array.from([121.5, 25.0, 121.25, 25.5]), [121.5, 25.0]);
    expect(out).toBeInstanceOf(Float32Array);
    expect(Array.from(out)).toEqual([0, 0, -0.25, 0.5]);
  });
});
