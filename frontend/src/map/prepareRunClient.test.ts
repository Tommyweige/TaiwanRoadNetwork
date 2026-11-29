import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { prepareRun, type PreparedRun } from "./layers";
import { transferablesForPrepared } from "./runTransfer";

type Mode = "ok" | "throwOnPost" | "errorEvent" | "errorReply";

/**
 * A stand-in Worker that moves data with real structured cloning (so anything listed for
 * transfer is detached on the sender, and duplicates throw DataCloneError) and runs
 * `prepareRun` the way prepareRun.worker.ts does.
 */
class FakeWorker extends EventTarget {
  static mode: Mode = "ok";
  static instances: FakeWorker[] = [];
  terminated = false;

  constructor() {
    super();
    FakeWorker.instances.push(this);
  }

  postMessage(message: unknown, options?: Transferable[] | StructuredSerializeOptions): void {
    const transfer = Array.isArray(options) ? options : options?.transfer;
    if (FakeWorker.mode === "throwOnPost") {
      throw new DOMException(
        "Failed to execute 'postMessage' on 'Worker': ArrayBuffer at index 3 is a duplicate of an earlier ArrayBuffer.",
        "DataCloneError",
      );
    }
    const { id, roads, playback, bbox } = structuredClone(message, { transfer }) as {
      id: number;
      roads: Roads;
      playback: FriendPlayback[];
      bbox?: [number, number, number, number];
    };
    queueMicrotask(() => {
      if (FakeWorker.mode === "errorEvent") {
        this.dispatchEvent(Object.assign(new Event("error"), { message: "worker crashed", error: null }));
        return;
      }
      if (FakeWorker.mode === "errorReply") {
        this.reply({ id, type: "error", message: "RangeError: predecessor edge outside edges" });
        return;
      }
      const prepared = prepareRun(roads, playback, bbox);
      this.reply({ id, type: "done", prepared }, transferablesForPrepared(prepared));
    });
  }

  private reply(data: unknown, transfer: Transferable[] = []): void {
    const cloned: unknown = structuredClone(data, { transfer });
    this.dispatchEvent(Object.assign(new Event("message"), { data: cloned }));
  }

  terminate(): void {
    this.terminated = true;
  }
}

/** Roads/playback whose int arrays share one buffer each, as decoded from the .bin bundles. */
function bundleLike(): { roads: Roads; playback: FriendPlayback[] } {
  const r = new ArrayBuffer(64);
  const roads: Roads = {
    nodeLon: Float64Array.from([0, 1, 2]),
    nodeLat: Float64Array.from([0, 0, 0]),
    edgeFrom: new Int32Array(r, 0, 2),
    edgeTo: new Int32Array(r, 8, 2),
    coordOffsets: new Uint32Array(r, 16, 3),
    coords: Float64Array.from([0, 0, 1, 0, 1, 0, 2, 0]),
  };
  roads.edgeFrom.set([0, 1]);
  roads.edgeTo.set([1, 2]);
  roads.coordOffsets.set([0, 2, 4]);
  const p = new ArrayBuffer(128);
  const i32 = (at: number, values: number[]) => {
    const a = new Int32Array(p, at * 16, values.length);
    a.set(values);
    return a;
  };
  const playback: FriendPlayback[] = [
    {
      friendId: "a",
      color: "#ff0000",
      stepCount: 2,
      settleNode: i32(0, [0, 1]),
      settleStep: i32(1, [1, 2]),
      settleDist: Float64Array.from([0, 1]),
      settlePredEdge: i32(2, [-1, 0]),
      discoverNode: i32(3, [0, 1]),
      discoverStep: i32(4, [0, 1]),
    },
  ];
  return { roads, playback };
}

function expectPrepared(prepared: PreparedRun): void {
  expect(prepared.roads.length).toBe(2);
  expect(Array.from(prepared.roads.startIndices)).toEqual([0, 2]);
  expect(prepared.friends).toHaveLength(1);
  expect(prepared.friends[0]!.tree.length).toBe(1);
  expect(prepared.friends[0]!.frontier.length).toBe(2);
}

describe("prepareRunAsync", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetModules();
    FakeWorker.mode = "ok";
    FakeWorker.instances = [];
    vi.stubGlobal("Worker", FakeWorker);
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    warn.mockRestore();
  });

  const load = () => import("./prepareRunClient");

  it("prepares in the worker with shared-buffer inputs and leaves them readable", async () => {
    const { prepareRunAsync } = await load();
    const { roads, playback } = bundleLike();
    const progress: number[] = [];
    const prepared = await prepareRunAsync(roads, playback, undefined, (pct) => progress.push(pct));
    expectPrepared(prepared);
    // The caller builds a Player from playback afterwards, so nothing may be detached.
    expect(Array.from(playback[0]!.settleStep)).toEqual([1, 2]);
    expect(Array.from(roads.edgeTo)).toEqual([1, 2]);
    expect(progress.at(-1)).toBe(100);
    expect(warn).not.toHaveBeenCalled();
    expect(FakeWorker.instances[0]!.terminated).toBe(false);
  });

  it("falls back to the main thread when postMessage throws DataCloneError", async () => {
    FakeWorker.mode = "throwOnPost";
    const { prepareRunAsync, WORKER_FALLBACK_WARNING } = await load();
    const { roads, playback } = bundleLike();
    expectPrepared(await prepareRunAsync(roads, playback));
    expect(warn).toHaveBeenCalledWith(
      WORKER_FALLBACK_WARNING,
      expect.objectContaining({ name: "DataCloneError" }),
    );
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
  });

  it("falls back with intact inputs when the worker fires an error event", async () => {
    FakeWorker.mode = "errorEvent";
    const { prepareRunAsync, WORKER_FALLBACK_WARNING } = await load();
    const { roads, playback } = bundleLike();
    // Non-empty result: the inputs were not detached by sending them to the worker.
    expectPrepared(await prepareRunAsync(roads, playback));
    expect(warn).toHaveBeenCalledWith(
      WORKER_FALLBACK_WARNING,
      expect.objectContaining({ message: "worker crashed" }),
    );
  });

  it("falls back when the worker reports an error and uses a fresh worker next time", async () => {
    FakeWorker.mode = "errorReply";
    const { prepareRunAsync } = await load();
    const first = bundleLike();
    expectPrepared(await prepareRunAsync(first.roads, first.playback));
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0]!.terminated).toBe(true);

    FakeWorker.mode = "ok";
    const second = bundleLike();
    expectPrepared(await prepareRunAsync(second.roads, second.playback));
    expect(FakeWorker.instances).toHaveLength(2);
  });

  it("rejects with the real error when the main-thread fallback fails too", async () => {
    FakeWorker.mode = "throwOnPost";
    const { prepareRunAsync } = await load();
    const { roads, playback } = bundleLike();
    playback[0]!.settlePredEdge[1] = 99;
    await expect(prepareRunAsync(roads, playback)).rejects.toThrow(/predecessor edge 99/);
  });
});
