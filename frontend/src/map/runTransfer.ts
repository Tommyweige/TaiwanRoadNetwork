import type { FriendPlayback } from "../types/playback";
import type { PreparedRun } from "./prepare";

/**
 * Adds a view's backing buffer once. Typed arrays decoded from one bundle (and
 * subarrays such as the road start indices) share a buffer, and postMessage
 * throws DataCloneError when a transfer list names the same buffer twice.
 */
function pushBuffer(seen: Set<ArrayBuffer>, value: ArrayBufferView | undefined): void {
  if (!value) return;
  const buf = value.buffer;
  if (buf instanceof ArrayBuffer) seen.add(buf);
}

/**
 * Buffers to transfer back from the worker. The worker drops `prepared` after
 * posting it, so detaching every buffer it references (shared ones included) is safe.
 */
export function transferablesForPrepared(prepared: PreparedRun): ArrayBuffer[] {
  const seen = new Set<ArrayBuffer>();
  const roads = prepared.roads;
  if ("startIndices" in roads) pushBuffer(seen, roads.startIndices);
  for (const attr of Object.values(roads.attributes)) pushBuffer(seen, attr.value);
  for (const friend of prepared.friends) {
    if ("startIndices" in friend.tree) pushBuffer(seen, friend.tree.startIndices);
    for (const attr of Object.values(friend.tree.attributes)) pushBuffer(seen, attr.value);
    for (const attr of Object.values(friend.frontier.attributes)) pushBuffer(seen, attr.value);
  }
  return [...seen];
}

/** Buffers to transfer back when both `playback` and `prepared` are built in the worker. */
export function transferablesForBundleRun(playback: FriendPlayback[], prepared: PreparedRun): ArrayBuffer[] {
  const seen = new Set<ArrayBuffer>(transferablesForPrepared(prepared));
  for (const f of playback) {
    pushBuffer(seen, f.settleNode);
    pushBuffer(seen, f.settleStep);
    pushBuffer(seen, f.settleDist);
    pushBuffer(seen, f.settlePredEdge);
    pushBuffer(seen, f.discoverNode);
    pushBuffer(seen, f.discoverStep);
  }
  return [...seen];
}
