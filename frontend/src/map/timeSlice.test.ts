import { describe, expect, it } from "vitest";
import type { Roads } from "../types/roads";
import type { FriendPlayback } from "../types/playback";
import { prepareRun, slicePathData, slicePointData } from "./prepare";
import { FRAME_BUDGET_MS, SLOW_FRAME_PAUSE_MS, TimeSlicePacer, slicePreparedRun } from "./timeSlice";

const roads: Roads = {
  nodeLon: Float64Array.from([0, 1, 2, 3, 4]),
  nodeLat: Float64Array.from([0, 0, 0, 0, 0]),
  edgeFrom: Int32Array.from([0, 1, 2, 3]),
  edgeTo: Int32Array.from([1, 2, 3, 4]),
  coordOffsets: Uint32Array.from([0, 2, 4, 6, 8]),
  coords: Float64Array.from([0, 0, 1, 0, 1, 0, 2, 0, 2, 0, 3, 0, 3, 0, 4, 0]),
};

const playback: FriendPlayback[] = [
  {
    friendId: "a",
    color: "#ff0000",
    stepCount: 5,
    settleNode: Int32Array.from([0, 1, 2, 3, 4]),
    settleStep: Int32Array.from([1, 2, 3, 4, 5]),
    settleDist: Float64Array.from([0, 1, 2, 3, 4]),
    settlePredEdge: Int32Array.from([-1, 0, 1, 2, 3]),
    discoverNode: Int32Array.from([0, 1, 2, 3, 4]),
    discoverStep: Int32Array.from([0, 1, 2, 3, 4]),
  },
];

describe("prepare normalized color attributes", () => {
  it("marks Uint8Array color attributes as normalized so deck.gl stays quiet", () => {
    const run = prepareRun(roads, playback, [0, -1, 4, 1]);
    expect(run.roads.attributes.getColor?.normalized).toBe(true);
    expect(run.friends[0]!.tree.attributes.getColor?.normalized).toBe(true);
    expect(run.friends[0]!.frontier.attributes.getFillColor?.normalized).toBe(true);
  });
});

describe("slicePathData & slicePointData", () => {
  it("rebases startIndices and slices typed array attributes cleanly", () => {
    const run = prepareRun(roads, playback, [0, -1, 4, 1]);
    const tree = run.friends[0]!.tree;
    expect(tree.length).toBe(4);
    const secondHalf = slicePathData(tree, 2, 4);
    expect(secondHalf.length).toBe(2);
    expect(Array.from(secondHalf.startIndices)).toEqual([0, 2]);
    expect(Array.from(secondHalf.attributes.getPath!.value)).toEqual([2, 0, 3, 0, 3, 0, 4, 0]);
    expect(Array.from(secondHalf.attributes.getFilterValue!.value)).toEqual([4, 4, 5, 5]);
    expect(secondHalf.attributes.getColor?.normalized).toBe(true);

    const pts = slicePointData(run.friends[0]!.frontier, 1, 4);
    expect(pts.length).toBe(3);
    expect(Array.from(pts.attributes.getPosition!.value)).toEqual([1, 0, 2, 0, 3, 0]);
    expect(pts.attributes.getFillColor?.normalized).toBe(true);
  });
});

describe("slicePreparedRun & TimeSlicePacer", () => {
  it("splits into fixed chunks and pauses chunk growth on slow frames", () => {
    const run = prepareRun(roads, playback, [0, -1, 4, 1]);
    const sliced = slicePreparedRun(run, 2);
    expect(sliced.totalChunks).toBe(3);
    expect(sliced.friends[0]!.treeChunks).toHaveLength(2);
    expect(sliced.friends[0]!.frontierChunks).toHaveLength(3);

    const pacer = new TimeSlicePacer(sliced.totalChunks);
    expect(pacer.step(100, 100)).toBe(1);
    // Slow previous frame (> SLOW_FRAME_PAUSE_MS): does not unlock more chunks.
    expect(pacer.step(100 + SLOW_FRAME_PAUSE_MS + 10, 100 + SLOW_FRAME_PAUSE_MS + 10)).toBe(1);
    // Budget exceeded on main thread: stays at 1.
    expect(pacer.step(500, performance.now() - FRAME_BUDGET_MS - 5)).toBe(1);
    // Fast frame within budget: unlocks next chunk(s).
    const now = performance.now();
    expect(pacer.step(now, now)).toBeGreaterThan(1);
  });
});
