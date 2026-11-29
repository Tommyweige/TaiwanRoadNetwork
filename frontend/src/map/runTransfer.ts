import type { PreparedRun } from "./prepare";

/**
 * Adds a view's backing buffer once. Typed arrays decoded from one bundle (and
 * subarrays such as the road start indices) share a buffer, and postMessage
 * throws DataCloneError when a transfer list names the same buffer twice.
 */
function pushBuffer(seen: Set<ArrayBuffer>, value: ArrayBufferView): void {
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
  pushBuffer(seen, roads.startIndices);
  for (const attr of Object.values(roads.attributes)) pushBuffer(seen, attr.value);
  for (const friend of prepared.friends) {
    pushBuffer(seen, friend.tree.startIndices);
    for (const attr of Object.values(friend.tree.attributes)) pushBuffer(seen, attr.value);
    for (const attr of Object.values(friend.frontier.attributes)) pushBuffer(seen, attr.value);
  }
  return [...seen];
}
