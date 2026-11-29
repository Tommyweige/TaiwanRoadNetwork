import { prepareRun } from "./layers";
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

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, roads, playback, bbox } = event.data;
  const prepared = prepareRun(roads, playback, bbox, (pct) => {
    const msg: ProgressMessage = { id, type: "progress", pct };
    self.postMessage(msg);
  });
  const msg: DoneMessage = { id, type: "done", prepared };
  const transfer = transferablesForPrepared(prepared);
  self.postMessage(msg, { transfer });
};