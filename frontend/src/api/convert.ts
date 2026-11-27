import type { FriendPlaybackJson, PlaybackJson, RoadsJson } from "../types/api";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";

/** True when every array has the same length. */
export function sameLength(...arrays: ArrayLike<number>[]): boolean {
  const n = arrays[0]?.length ?? 0;
  return arrays.every((a) => a.length === n);
}

function assertSameLength(what: string, ...arrays: ArrayLike<number>[]): void {
  if (!sameLength(...arrays)) {
    throw new Error(`${what}: arrays have different lengths`);
  }
}

/** The road network arrays, before conversion to their final typed form. */
export interface RoadArrays {
  nodeLon: ArrayLike<number>;
  nodeLat: ArrayLike<number>;
  edgeFrom: ArrayLike<number>;
  edgeTo: ArrayLike<number>;
  coordOffsets: ArrayLike<number>;
  coords: ArrayLike<number>;
}

export type RoadsProblem =
  | "nodeLengths"
  | "edgeLengths"
  | "offsetCount"
  | "offsetStart"
  | "offsetOrder"
  | "offsetEnd";

/** First consistency problem in a road network, or null when it is consistent. */
export function roadsProblem(r: RoadArrays): RoadsProblem | null {
  if (!sameLength(r.nodeLon, r.nodeLat)) return "nodeLengths";
  if (!sameLength(r.edgeFrom, r.edgeTo)) return "edgeLengths";
  const nEdges = r.edgeFrom.length;
  const offsets = r.coordOffsets;
  if (offsets.length !== nEdges + 1) return "offsetCount";
  if (offsets[0] !== 0) return "offsetStart";
  for (let i = 1; i < offsets.length; i++) {
    if ((offsets[i] as number) < (offsets[i - 1] as number)) return "offsetOrder";
  }
  if ((offsets[nEdges] as number) * 2 !== r.coords.length) return "offsetEnd";
  return null;
}

function roadsProblemMessage(problem: RoadsProblem, r: RoadArrays): string {
  switch (problem) {
    case "nodeLengths":
      return "roads nodes: arrays have different lengths";
    case "edgeLengths":
      return "roads edges: arrays have different lengths";
    case "offsetCount":
      return `roads: coord_offsets must have ${r.edgeFrom.length + 1} entries, got ${r.coordOffsets.length}`;
    case "offsetStart":
      return "roads: coord_offsets must start at 0";
    case "offsetOrder":
      return "roads: coord_offsets must be non-decreasing";
    case "offsetEnd":
      return "roads: last coord_offset does not match the number of coordinates";
  }
}

export function toRoads(json: RoadsJson): Roads {
  const { nodes, edges } = json;
  const arrays: RoadArrays = {
    nodeLon: nodes.lon,
    nodeLat: nodes.lat,
    edgeFrom: edges.from_index,
    edgeTo: edges.to_index,
    coordOffsets: edges.coord_offsets,
    coords: edges.coords,
  };
  const problem = roadsProblem(arrays);
  if (problem) throw new Error(roadsProblemMessage(problem, arrays));
  return {
    nodeLon: Float64Array.from(nodes.lon),
    nodeLat: Float64Array.from(nodes.lat),
    edgeFrom: Int32Array.from(edges.from_index),
    edgeTo: Int32Array.from(edges.to_index),
    coordOffsets: Uint32Array.from(edges.coord_offsets),
    coords: Float64Array.from(edges.coords),
  };
}

export function toFriendPlayback(json: FriendPlaybackJson): FriendPlayback {
  assertSameLength(
    `playback ${json.friendId} settle`,
    json.settleNode,
    json.settleStep,
    json.settleDist,
    json.settlePredEdge,
  );
  assertSameLength(`playback ${json.friendId} discover`, json.discoverNode, json.discoverStep);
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
