import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { prepareRun, type PreparedRun } from "./layers";
import type { BBox } from "./searchStyle";
import {
  transferablesForPlayback,
  transferablesForRoads,
} from "./runTransfer";

let worker: Worker | null = null;
let nextId = 1;

/** Future: cache `prepared.friends[*].tree` by friend position + region when only the objective changes. */

function getWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (worker === null) {
    worker = new Worker(new URL("./prepareRun.worker.ts", import.meta.url), { type: "module" });
  }
  return worker;
}

/**
 * Build deck binary layers off the main thread when workers are available.
 * Falls back to the main thread in Node tests.
 */
export function prepareRunAsync(
  roads: Roads,
  playback: FriendPlayback[],
  bbox?: BBox,
  onProgress?: (pct: number) => void,
): Promise<PreparedRun> {
  const job = getWorker();
  onProgress?.(0);
  if (job === null) {
    const prepared = prepareRun(roads, playback, bbox, onProgress);
    return Promise.resolve(prepared);
  }
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const onMessage = (
      event: MessageEvent<
        | { id: number; type: "progress"; pct: number }
        | { id: number; type: "done"; prepared: PreparedRun }
        | { id: number; prepared: PreparedRun }
      >,
    ) => {
      if (event.data.id !== id) return;
      if ("type" in event.data && event.data.type === "progress") {
        onProgress?.(event.data.pct);
        return;
      }
      if (!("type" in event.data) || event.data.type !== "done") return;
      job.removeEventListener("message", onMessage);
      job.removeEventListener("error", onError);
      onProgress?.(100);
      resolve(event.data.prepared);
    };
    const onError = (event: ErrorEvent) => {
      job.removeEventListener("message", onMessage);
      job.removeEventListener("error", onError);
      reject(event.error ?? new Error(event.message));
    };
    job.addEventListener("message", onMessage);
    job.addEventListener("error", onError);
    const transfer = [...transferablesForRoads(roads), ...transferablesForPlayback(playback)];
    job.postMessage({ id, roads, playback, bbox }, transfer);
  });
}