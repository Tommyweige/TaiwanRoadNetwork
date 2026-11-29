/**
 * Per-run deck.gl binary attributes (plain typed arrays). No deck.gl import here, so the
 * prepareRun worker stays small; ``layers.ts`` turns these into layers.
 */
import { lighten } from "../components/format";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { buildFrontierPoints, buildRoadPaths, buildTreePaths } from "./binary";
import { featherPoints, featherVertexColors, type BBox } from "./searchStyle";

type RGB = [number, number, number];

/** deck.gl binary data objects, built once per run; their identity must stay stable. */
export interface BinaryPathData {
  length: number;
  startIndices: Uint32Array;
  attributes: Record<string, { value: Float64Array | Float32Array | Uint8Array; size: number }>;
}
export interface BinaryPointData {
  length: number;
  attributes: Record<string, { value: Float64Array | Float32Array | Uint8Array; size: number }>;
}

export interface PreparedFriend {
  friendId: string;
  color: RGB;
  light: RGB;
  tree: BinaryPathData;
  frontier: BinaryPointData;
}

export interface PreparedRun {
  roads: BinaryPathData;
  friends: PreparedFriend[];
}

export function prepareRun(
  roads: Roads,
  playback: FriendPlayback[],
  bbox?: BBox,
  onProgress?: (pct: number) => void,
): PreparedRun {
  onProgress?.(5);
  const r = buildRoadPaths(roads);
  const roadColors = featherVertexColors(r.positions, r.startIndices, bbox, [90, 110, 140], 40);
  onProgress?.(15);
  const friends = playback.map((f, index) => {
    const color = lighten(f.color, 0);
    const light = lighten(f.color, 0.45);
    const tree = buildTreePaths(roads, f);
    const frontier = buildFrontierPoints(roads, f);
    const treeColors = featherVertexColors(tree.positions, tree.startIndices, bbox, color, 255);
    const frontierColors = featherPoints(frontier.positions, light, 220, bbox);
    if (playback.length > 0) {
      onProgress?.(15 + Math.round(((index + 1) / playback.length) * 80));
    }
    return {
      friendId: f.friendId,
      color,
      light,
      tree: {
        length: tree.length,
        startIndices: tree.startIndices,
        attributes: {
          getPath: { value: tree.positions, size: 2 },
          getFilterValue: { value: tree.filterValues, size: 1 },
          getColor: { value: treeColors, size: 4 },
        },
      },
      frontier: {
        length: frontier.length,
        attributes: {
          getPosition: { value: frontier.positions, size: 2 },
          getFilterValue: { value: frontier.filterValues, size: 2 },
          getFillColor: { value: frontierColors, size: 4 },
        },
      },
    };
  });
  onProgress?.(100);
  return {
    roads: {
      length: r.length,
      startIndices: r.startIndices,
      attributes: {
        getPath: { value: r.positions, size: 2 },
        getColor: { value: roadColors, size: 4 },
      },
    },
    friends,
  };
}
