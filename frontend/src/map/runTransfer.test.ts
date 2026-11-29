import { describe, expect, it } from "vitest";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { prepareRun, type PreparedRun } from "./layers";
import { transferablesForPrepared } from "./runTransfer";

/**
 * Roads laid out like `roadsFromBundle` returns them: the Int32/Uint32 arrays are views
 * over one downloaded buffer; the float arrays are copies with their own buffers.
 */
function bundleLikeRoads(): Roads {
  const shared = new ArrayBuffer(64);
  const edgeFrom = new Int32Array(shared, 0, 2);
  const edgeTo = new Int32Array(shared, 8, 2);
  const coordOffsets = new Uint32Array(shared, 16, 3);
  edgeFrom.set([0, 1]);
  edgeTo.set([1, 2]);
  coordOffsets.set([0, 2, 4]);
  return {
    nodeLon: Float64Array.from([0, 1, 2]),
    nodeLat: Float64Array.from([0, 0, 0]),
    edgeFrom,
    edgeTo,
    coordOffsets,
    coords: Float64Array.from([0, 0, 1, 0, 1, 0, 2, 0]),
  };
}

/** Playback laid out like `playbackFromBundle`: one buffer shared by both friends' int arrays. */
function bundleLikePlayback(): FriendPlayback[] {
  const shared = new ArrayBuffer(512);
  let offset = 0;
  const i32 = (values: number[]) => {
    const a = new Int32Array(shared, offset, values.length);
    a.set(values);
    offset += 32;
    return a;
  };
  const friend = (friendId: string, source: number, edge: number): FriendPlayback => ({
    friendId,
    color: "#ff0000",
    stepCount: 2,
    settleNode: i32([source, 1]),
    settleStep: i32([1, 2]),
    settleDist: Float64Array.from([0, 1]),
    settlePredEdge: i32([-1, edge]),
    discoverNode: i32([source, 1]),
    discoverStep: i32([0, 1]),
  });
  return [friend("a", 0, 0), friend("b", 2, 1)];
}

/** The input transfer list bd95bec sent to the worker: one entry per typed array, no dedup. */
function naiveInputTransfer(roads: Roads, playback: FriendPlayback[]): ArrayBuffer[] {
  const views: ArrayBufferView[] = [
    roads.nodeLon,
    roads.nodeLat,
    roads.edgeFrom,
    roads.edgeTo,
    roads.coordOffsets,
    roads.coords,
    ...playback.flatMap((f) => [
      f.settleNode,
      f.settleStep,
      f.settleDist,
      f.settlePredEdge,
      f.discoverNode,
      f.discoverStep,
    ]),
  ];
  return views.map((v) => v.buffer as ArrayBuffer);
}

describe("transfer lists with shared buffers", () => {
  it("reproduces the DataCloneError: a per-array list names a shared buffer twice", () => {
    const roads = bundleLikeRoads();
    const playback = bundleLikePlayback();
    const transfer = naiveInputTransfer(roads, playback);
    // edgeFrom (index 2) and edgeTo (index 3) share one buffer, as in production.
    expect(transfer[3]).toBe(transfer[2]);
    expect(() => structuredClone({ roads, playback }, { transfer })).toThrow(
      expect.objectContaining({ name: "DataCloneError" }),
    );
    // A failed clone detaches nothing.
    expect(roads.edgeTo.length).toBe(2);
  });

  it("lists each prepared buffer once and the list clones without error", () => {
    const prepared = prepareRun(bundleLikeRoads(), bundleLikePlayback());
    // Make two attributes share a buffer too, like startIndices does with the roads bundle.
    const [a, b] = prepared.friends.map((f) => f.tree.attributes.getFilterValue!);
    const shared = new Float32Array(a!.value.length + b!.value.length);
    a!.value = shared.subarray(0, a!.value.length);
    b!.value = shared.subarray(a!.value.length);

    const transfer = transferablesForPrepared(prepared);
    expect(new Set(transfer).size).toBe(transfer.length);
    expect(transfer).toContain(prepared.roads.startIndices.buffer);
    expect(transfer).toContain(shared.buffer);

    const received = structuredClone(prepared, { transfer }) as PreparedRun;
    expect(received.roads.length).toBe(2);
    expect(Array.from(received.roads.startIndices)).toEqual([0, 2]);
    expect(received.friends[1]!.tree.length).toBe(prepared.friends[1]!.tree.length);
  });
});
