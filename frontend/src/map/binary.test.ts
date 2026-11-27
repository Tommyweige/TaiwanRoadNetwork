import { describe, expect, it } from "vitest";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import {
  NEVER_STEP,
  buildFrontierPoints,
  buildRoadPaths,
  buildTreePaths,
  frontierFilterRange,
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
