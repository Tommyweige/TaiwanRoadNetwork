import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import type { PreparedRun } from "./layers";

function pushBuffer(arrays: Transferable[], value: ArrayBufferView): void {
  const buf = value.buffer;
  if (buf instanceof ArrayBuffer) arrays.push(buf);
}

/** Typed-array buffers to transfer with postMessage so the main thread is not blocked cloning. */
export function transferablesForRoads(roads: Roads): Transferable[] {
  const out: Transferable[] = [];
  pushBuffer(out, roads.nodeLon);
  pushBuffer(out, roads.nodeLat);
  pushBuffer(out, roads.edgeFrom);
  pushBuffer(out, roads.edgeTo);
  pushBuffer(out, roads.coordOffsets);
  pushBuffer(out, roads.coords);
  return out;
}

export function transferablesForPlayback(playback: FriendPlayback[]): Transferable[] {
  const out: Transferable[] = [];
  for (const friend of playback) {
    pushBuffer(out, friend.settleNode);
    pushBuffer(out, friend.settleStep);
    pushBuffer(out, friend.settleDist);
    pushBuffer(out, friend.settlePredEdge);
    pushBuffer(out, friend.discoverNode);
    pushBuffer(out, friend.discoverStep);
  }
  return out;
}

export function transferablesForPrepared(prepared: PreparedRun): Transferable[] {
  const out: Transferable[] = [];
  const roads = prepared.roads;
  pushBuffer(out, roads.startIndices);
  for (const attr of Object.values(roads.attributes)) pushBuffer(out, attr.value);
  for (const friend of prepared.friends) {
    pushBuffer(out, friend.tree.startIndices);
    for (const attr of Object.values(friend.tree.attributes)) pushBuffer(out, attr.value);
    for (const attr of Object.values(friend.frontier.attributes)) pushBuffer(out, attr.value);
  }
  return out;
}