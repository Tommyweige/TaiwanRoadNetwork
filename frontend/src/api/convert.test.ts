import { describe, expect, it } from "vitest";
import { toFriendPlayback, toPlayback, toRoads } from "./convert";
import type { FriendPlaybackJson, RoadsJson } from "../types/api";

const roadsJson: RoadsJson = {
  nodes: { lon: [121.0, 121.1, 121.2], lat: [25.0, 25.1, 25.2] },
  edges: {
    from_index: [0, 1],
    to_index: [1, 2],
    coord_offsets: [0, 2, 5],
    coords: [121.0, 25.0, 121.1, 25.1, 121.1, 25.1, 121.15, 25.15, 121.2, 25.2],
  },
};

function withEdges(edges: Partial<RoadsJson["edges"]>): RoadsJson {
  return { ...roadsJson, edges: { ...roadsJson.edges, ...edges } };
}

describe("toRoads", () => {
  it("converts to typed arrays with the same lengths and values", () => {
    const r = toRoads(roadsJson);
    expect(r.nodeLon).toBeInstanceOf(Float64Array);
    expect(r.nodeLat).toBeInstanceOf(Float64Array);
    expect(r.edgeFrom).toBeInstanceOf(Int32Array);
    expect(r.edgeTo).toBeInstanceOf(Int32Array);
    expect(r.coordOffsets).toBeInstanceOf(Uint32Array);
    expect(r.coords).toBeInstanceOf(Float64Array);
    expect(r.nodeLon.length).toBe(3);
    expect(r.edgeTo.length).toBe(2);
    expect(Array.from(r.coordOffsets)).toEqual([0, 2, 5]);
    expect(r.coords.length).toBe(10);
    expect(r.coords[6]).toBeCloseTo(121.15);
  });

  it("rejects mismatched node arrays", () => {
    expect(() => toRoads({ ...roadsJson, nodes: { lon: [1, 2], lat: [1] } })).toThrow();
  });

  it("rejects mismatched edge endpoint arrays", () => {
    expect(() => toRoads(withEdges({ to_index: [1] }))).toThrow();
  });

  it("rejects offsets that do not have n_edges + 1 entries", () => {
    expect(() => toRoads(withEdges({ coord_offsets: [0, 5] }))).toThrow();
  });

  it("rejects offsets whose last value does not match the coordinate count", () => {
    expect(() => toRoads(withEdges({ coord_offsets: [0, 2, 4] }))).toThrow();
  });

  it("rejects decreasing offsets", () => {
    expect(() =>
      toRoads(withEdges({ coord_offsets: [0, 3, 2], coords: roadsJson.edges.coords.slice(0, 4) })),
    ).toThrow();
  });
});

describe("toFriendPlayback", () => {
  const json: FriendPlaybackJson = {
    friendId: "a",
    color: "#ff0000",
    stepCount: 2,
    settleNode: [0, 1],
    settleStep: [1, 2],
    settleDist: [0, 12.5],
    settlePredEdge: [-1, 0],
    discoverNode: [0, 1],
    discoverStep: [0, 1],
  };

  it("converts every array to its typed form", () => {
    const p = toFriendPlayback(json);
    expect(p.settleNode).toBeInstanceOf(Int32Array);
    expect(p.settleStep).toBeInstanceOf(Int32Array);
    expect(p.settleDist).toBeInstanceOf(Float64Array);
    expect(p.settlePredEdge).toBeInstanceOf(Int32Array);
    expect(p.discoverNode).toBeInstanceOf(Int32Array);
    expect(p.discoverStep).toBeInstanceOf(Int32Array);
    expect(Array.from(p.settlePredEdge)).toEqual([-1, 0]);
    expect(p.settleDist[1]).toBe(12.5);
    expect(p.stepCount).toBe(2);
    expect(p.friendId).toBe("a");
    expect(p.color).toBe("#ff0000");
  });

  it("rejects settle arrays of different lengths", () => {
    expect(() => toFriendPlayback({ ...json, settleDist: [0] })).toThrow();
  });

  it("rejects discover arrays of different lengths", () => {
    expect(() => toFriendPlayback({ ...json, discoverStep: [0] })).toThrow();
  });

  it("converts the whole playback response", () => {
    const all = toPlayback({ friends: [json, { ...json, friendId: "b" }] });
    expect(all.map((f) => f.friendId)).toEqual(["a", "b"]);
  });
});
