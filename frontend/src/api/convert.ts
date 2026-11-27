import type { FriendPlaybackJson, PlaybackJson, RoadsJson } from "../types/api";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";

function sameLength(what: string, ...arrays: ArrayLike<number>[]): void {
  const n = arrays[0]?.length ?? 0;
  if (arrays.some((a) => a.length !== n)) {
    throw new Error(`${what}: arrays have different lengths`);
  }
}

export function toRoads(json: RoadsJson): Roads {
  const { nodes, edges } = json;
  sameLength("roads nodes", nodes.lon, nodes.lat);
  sameLength("roads edges", edges.from_index, edges.to_index);
  const nEdges = edges.from_index.length;
  const offsets = edges.coord_offsets;
  if (offsets.length !== nEdges + 1) {
    throw new Error(`roads: coord_offsets must have ${nEdges + 1} entries, got ${offsets.length}`);
  }
  if (offsets[0] !== 0) throw new Error("roads: coord_offsets must start at 0");
  for (let i = 1; i < offsets.length; i++) {
    if ((offsets[i] as number) < (offsets[i - 1] as number)) {
      throw new Error("roads: coord_offsets must be non-decreasing");
    }
  }
  if ((offsets[nEdges] as number) * 2 !== edges.coords.length) {
    throw new Error("roads: last coord_offset does not match the number of coordinates");
  }
  return {
    nodeLon: Float64Array.from(nodes.lon),
    nodeLat: Float64Array.from(nodes.lat),
    edgeFrom: Int32Array.from(edges.from_index),
    edgeTo: Int32Array.from(edges.to_index),
    coordOffsets: Uint32Array.from(offsets),
    coords: Float64Array.from(edges.coords),
  };
}

export function toFriendPlayback(json: FriendPlaybackJson): FriendPlayback {
  sameLength(
    `playback ${json.friendId} settle`,
    json.settleNode,
    json.settleStep,
    json.settleDist,
    json.settlePredEdge,
  );
  sameLength(`playback ${json.friendId} discover`, json.discoverNode, json.discoverStep);
  return {
    friendId: json.friendId,
    color: json.color,
    stepCount: json.stepCount,
    settleNode: Int32Array.from(json.settleNode),
    settleStep: Int32Array.from(json.settleStep),
    settleDist: Float64Array.from(json.settleDist),
    settlePredEdge: Int32Array.from(json.settlePredEdge),
    discoverNode: Int32Array.from(json.discoverNode),
    discoverStep: Int32Array.from(json.discoverStep),
  };
}

export function toPlayback(json: PlaybackJson): FriendPlayback[] {
  return json.friends.map(toFriendPlayback);
}
