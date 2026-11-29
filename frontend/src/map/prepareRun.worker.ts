import { prepareRun } from "./prepare";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import type { BBox } from "./searchStyle";
import { transferablesForPrepared } from "./runTransfer";

type Request = {
  id: number;
  roads: Roads;
  playback: FriendPlayback[];
  bbox?: BBox;
};

type ProgressMessage = { id: number; type: "progress"; pct: number };
type DoneMessage = { id: number; type: "done"; prepared: ReturnType<typeof prepareRun> };
type ErrorMessage = { id: number; type: "error"; message: string };

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, roads, playback, bbox } = event.data;
  try {
    const prepared = prepareRun(roads, playback, bbox, (pct) => {
      const msg: ProgressMessage = { id, type: "progress", pct };
      self.postMessage(msg);
    });
    const msg: DoneMessage = { id, type: "done", prepared };
    self.postMessage(msg, { transfer: transferablesForPrepared(prepared) });
  } catch (e) {
    // Report instead of throwing so the page can fall back to the main thread.
    const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    const msg: ErrorMessage = { id, type: "error", message };
    self.postMessage(msg);
  }
};
