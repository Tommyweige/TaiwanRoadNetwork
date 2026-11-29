import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { prepareRun, type PreparedRun } from "./prepare";
import type { BBox } from "./searchStyle";

/** Logged (with the cause) whenever the worker path fails and the main thread takes over. */
export const WORKER_FALLBACK_WARNING = "prepareRun worker failed; preparing on the main thread";

let worker: Worker | null = null;
let nextId = 1;

/** Future: cache `prepared.friends[*].tree` by friend position + region when only the objective changes. */

function getWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (worker === null) {
    try {
      worker = new Worker(new URL("./prepareRun.worker.ts", import.meta.url), { type: "module" });
    } catch (e) {
      console.warn(WORKER_FALLBACK_WARNING, e);
      return null;
    }
  }
  return worker;
}

/** Drops a worker that failed so the next run starts a fresh one. */
function discardWorker(job: Worker): void {
  if (worker === job) worker = null;
  job.terminate();
}

type WorkerReply =
  | { id: number; type: "progress"; pct: number }
  | { id: number; type: "done"; prepared: PreparedRun }
  | { id: number; type: "error"; message: string };

function prepareInWorker(
  job: Worker,
  roads: Roads,
  playback: FriendPlayback[],
  bbox: BBox | undefined,
  onProgress?: (pct: number) => void,
): Promise<PreparedRun> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      job.removeEventListener("message", onMessage);
      job.removeEventListener("messageerror", onMessageError);
      job.removeEventListener("error", onError);
    };
    const fail = (error: unknown) => {
      cleanup();
      reject(error);
    };
    const onMessage = (event: MessageEvent<WorkerReply>) => {
      const data = event.data;
      if (data.id !== id) return;
      if (data.type === "progress") {
        onProgress?.(data.pct);
      } else if (data.type === "done") {
        cleanup();
        resolve(data.prepared);
      } else if (data.type === "error") {
        fail(new Error(data.message));
      }
    };
    const onMessageError = () => fail(new Error("worker reply could not be deserialized"));
    // Across threads `event.error` is usually null; the message carries the text.
    const onError = (event: ErrorEvent) => fail(event.error ?? new Error(event.message || "worker error"));
    job.addEventListener("message", onMessage);
    job.addEventListener("messageerror", onMessageError);
    job.addEventListener("error", onError);
    try {
      // Cloned, not transferred: the caller keeps using `playback` (Player), and a
      // main-thread fallback needs both inputs intact if the worker fails later.
      job.postMessage({ id, roads, playback, bbox });
    } catch (e) {
      fail(e);
    }
  });
}

/**
 * Build deck binary layers off the main thread when workers are available.
 * Runs on the main thread in Node tests, and whenever the worker path fails.
 */
export async function prepareRunAsync(
  roads: Roads,
  playback: FriendPlayback[],
  bbox?: BBox,
  onProgress?: (pct: number) => void,
): Promise<PreparedRun> {
  onProgress?.(0);
  const job = getWorker();
  if (job !== null) {
    try {
      const prepared = await prepareInWorker(job, roads, playback, bbox, onProgress);
      onProgress?.(100);
      return prepared;
    } catch (e) {
      console.warn(WORKER_FALLBACK_WARNING, e);
      discardWorker(job);
      onProgress?.(0);
    }
  }
  return prepareRun(roads, playback, bbox, onProgress);
}
