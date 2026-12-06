import { decodeRunBundles } from "../api/bundle";
import { prepareRun, type PrepareOptions, type PreparedRun } from "./prepare";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import type { BBox } from "./searchStyle";
import { transferablesForBundleRun, transferablesForPrepared } from "./runTransfer";

type Request =
  | {
      id: number;
      kind?: "prepared";
      roads: Roads;
      playback: FriendPlayback[];
      bbox?: BBox;
      options?: PrepareOptions;
    }
  | {
      id: number;
      kind: "bundles";
      roadsBuf: ArrayBuffer;
      playbackBuf: ArrayBuffer;
      bbox?: BBox;
      options?: PrepareOptions;
    };

type ProgressMessage = { id: number; type: "progress"; pct: number };
type DoneMessage =
  | { id: number; type: "done"; prepared: PreparedRun }
  | { id: number; type: "done-bundles"; playback: FriendPlayback[]; prepared: PreparedRun };
type ErrorMessage = { id: number; type: "error"; message: string };

self.onmessage = (event: MessageEvent<Request>) => {
  const req = event.data;
  const { id, bbox, options } = req;
  const report = (pct: number) => {
    const msg: ProgressMessage = { id, type: "progress", pct };
    self.postMessage(msg);
  };
  try {
    if (req.kind === "bundles") {
      report(2);
      const { roads, playback, twinFlags } = decodeRunBundles(req.roadsBuf, req.playbackBuf);
      const prepared = prepareRun(roads, playback, bbox, report, { ...options, twinFlags });
      const msg: DoneMessage = { id, type: "done-bundles", playback, prepared };
      self.postMessage(msg, { transfer: transferablesForBundleRun(playback, prepared) });
      return;
    }
    const prepared = prepareRun(req.roads, req.playback, bbox, report, options);
    const msg: DoneMessage = { id, type: "done", prepared };
    self.postMessage(msg, { transfer: transferablesForPrepared(prepared) });
  } catch (e) {
    // Report instead of throwing so the page can fall back to the main thread.
    const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    const msg: ErrorMessage = { id, type: "error", message };
    self.postMessage(msg);
  }
};
