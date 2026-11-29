import { prepareRun } from "./layers";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import type { BBox } from "./searchStyle";

type Request = {
  id: number;
  roads: Roads;
  playback: FriendPlayback[];
  bbox?: BBox;
};

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, roads, playback, bbox } = event.data;
  const prepared = prepareRun(roads, playback, bbox);
  self.postMessage({ id, prepared });
};