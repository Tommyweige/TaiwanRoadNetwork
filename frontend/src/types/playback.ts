/** Playback data for one friend's search, as sent by the backend. */
export interface FriendPlayback {
  friendId: string;
  color: string; // "#RRGGBB"
  stepCount: number; // number of expansion steps (>= 0)
  // nodes in settle order; arrays are parallel, length = number of settled nodes
  settleNode: Int32Array; // index into the region node list
  settleStep: Int32Array; // step at which it was settled (1..stepCount, non-decreasing)
  settleDist: Float64Array; // final distance in metres
  settlePredEdge: Int32Array; // index into region edge list of the predecessor edge, -1 for the source
  // first discovery (first QUEUE_PUSH) per node, parallel arrays
  discoverNode: Int32Array;
  discoverStep: Int32Array; // 0 for the source
}
