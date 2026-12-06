/**
 * Per-run deck.gl binary attributes (plain typed arrays). No deck.gl import here, so the
 * prepareRun worker stays small; ``layers.ts`` turns these into layers.
 */
import { mapThemeTokens, schemeFrontierColor, schemeRouteColor, type ColorScheme, type RGB } from "../theme";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { buildFrontierPoints, buildRoadPaths, buildTreePaths } from "./binary";
import { featherPoints, featherVertexColors, type BBox } from "./searchStyle";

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
  sourceColor: string;
  color: RGB;
  light: RGB;
  tree: BinaryPathData;
  frontier: BinaryPointData;
}

export interface PreparedRun {
  scheme: ColorScheme;
  roads: BinaryPathData;
  friends: PreparedFriend[];
}

export function prepareRun(
  roads: Roads,
  playback: FriendPlayback[],
  bbox?: BBox,
  onProgress?: (pct: number) => void,
  scheme: ColorScheme = "dark",
): PreparedRun {
  onProgress?.(5);
  const tokens = mapThemeTokens(scheme);
  const r = buildRoadPaths(roads);
  const roadColors = featherVertexColors(r.positions, r.startIndices, bbox, tokens.roadsRgb, tokens.roadsAlpha);
  onProgress?.(15);
  const friends = playback.map((f, index) => {
    const color = schemeRouteColor(f.color, scheme);
    const light = schemeFrontierColor(f.color, scheme);
    const tree = buildTreePaths(roads, f);
    const frontier = buildFrontierPoints(roads, f);
    const treeColors = featherVertexColors(tree.positions, tree.startIndices, bbox, color, 255);
    const frontierColors = featherPoints(frontier.positions, light, 220, bbox);
    if (playback.length > 0) {
      onProgress?.(15 + Math.round(((index + 1) / playback.length) * 80));
    }
    return {
      friendId: f.friendId,
      sourceColor: f.color,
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
    scheme,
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

function replaceRgb(source: Uint8Array, rgb: RGB, alphaScale = 1): Uint8Array {
  const out = new Uint8Array(source.length);
  for (let i = 0; i < source.length; i += 4) {
    out[i] = rgb[0];
    out[i + 1] = rgb[1];
    out[i + 2] = rgb[2];
    const a = source[i + 3] ?? 0;
    out[i + 3] = alphaScale === 1 ? a : Math.min(255, Math.round(a * alphaScale));
  }
  return out;
}

/**
 * Re-tints an already prepared run for `scheme` without rebuilding path geometry or re-running the worker.
 * Preserves each vertex's feathered edge alpha and creates new typed arrays so deck.gl uploads them.
 */
export function recolorPreparedRun(prepared: PreparedRun, scheme: ColorScheme): PreparedRun {
  if (prepared.scheme === scheme) return prepared;
  const prevTokens = mapThemeTokens(prepared.scheme);
  const nextTokens = mapThemeTokens(scheme);
  const roadScale = prevTokens.roadsAlpha > 0 ? nextTokens.roadsAlpha / prevTokens.roadsAlpha : 1;
  const oldRoadColor = prepared.roads.attributes.getColor?.value;
  const nextRoads: BinaryPathData =
    oldRoadColor instanceof Uint8Array
      ? {
          ...prepared.roads,
          attributes: {
            ...prepared.roads.attributes,
            getColor: { value: replaceRgb(oldRoadColor, nextTokens.roadsRgb, roadScale), size: 4 },
          },
        }
      : prepared.roads;

  const friends = prepared.friends.map((f) => {
    const color = schemeRouteColor(f.sourceColor, scheme);
    const light = schemeFrontierColor(f.sourceColor, scheme);
    const oldTreeColor = f.tree.attributes.getColor?.value;
    const oldFrontierColor = f.frontier.attributes.getFillColor?.value;
    return {
      ...f,
      color,
      light,
      tree:
        oldTreeColor instanceof Uint8Array
          ? {
              ...f.tree,
              attributes: {
                ...f.tree.attributes,
                getColor: { value: replaceRgb(oldTreeColor, color), size: 4 },
              },
            }
          : f.tree,
      frontier:
        oldFrontierColor instanceof Uint8Array
          ? {
              ...f.frontier,
              attributes: {
                ...f.frontier.attributes,
                getFillColor: { value: replaceRgb(oldFrontierColor, light), size: 4 },
              },
            }
          : f.frontier,
    };
  });

  return { scheme, roads: nextRoads, friends };
}
