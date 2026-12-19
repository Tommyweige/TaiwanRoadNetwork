/**
 * Per-run deck.gl binary attributes (plain typed arrays). No deck.gl import here, so the
 * prepareRun worker stays small; ``layers.ts`` turns these into layers.
 */
import { mapThemeTokens, schemeFrontierColor, schemeRouteColor, type ColorScheme, type RGB } from "../theme";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import {
  buildFrontierPoints,
  buildRoadPaths,
  buildTreePaths,
  buildTwinFreeRoadPaths,
  simplifyRoads,
  toOffsets,
  type BinaryPaths,
} from "./binary";
import { featherPoints, featherVertexColors, type BBox } from "./searchStyle";

export interface BinaryAttribute {
  value: Float64Array | Float32Array | Uint8Array;
  size: number;
  normalized?: boolean;
}

/** deck.gl binary data objects, built once per run; their identity must stay stable. */
export interface BinaryPathData {
  length: number;
  startIndices: Uint32Array;
  /** Set when positions are 32-bit offsets from this lon, lat (deck.gl LNGLAT_OFFSETS). */
  coordinateOrigin?: [number, number, number];
  attributes: Record<string, BinaryAttribute>;
}
export interface BinaryPointData {
  length: number;
  coordinateOrigin?: [number, number, number];
  attributes: Record<string, BinaryAttribute>;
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

export interface PrepareOptions {
  scheme?: ColorScheme;
  /**
   * Phone GPUs: shape points that would move a line by under a fraction of a pixel (with the
   * region filling the screen) are dropped, two-way roads are drawn once, and positions are
   * 32-bit offsets. Every road and tree edge is still drawn.
   */
  lite?: boolean;
  /** From the roads bundle; lets `lite` draw each two-way road once. */
  twinFlags?: Uint8Array;
  /** Skip building background road geometry (phones show the basemap roads instead). */
  skipRoads?: boolean;
}

/** Simplification tolerance as a share of the region's longer side (~0.25 px on a phone). */
const LITE_TOLERANCE = 1 / 1500;

export function liteTolerance(bbox: BBox | undefined): number {
  if (!bbox) return 0;
  const span = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]);
  return span > 0 ? span * LITE_TOLERANCE : 0;
}

/** Alpha of two identical lines stacked with ordinary blending. */
function stackedAlpha(alpha: number): number {
  const a = alpha / 255;
  return Math.round(255 * (1 - (1 - a) * (1 - a)));
}

function roadPaths(roads: Roads, bbox: BBox | undefined, rgb: RGB, alpha: number, twinFlags?: Uint8Array) {
  if (!twinFlags || twinFlags.length !== roads.edgeFrom.length) {
    const r: BinaryPaths = buildRoadPaths(roads);
    return { r, colors: featherVertexColors(r.positions, r.startIndices, bbox, rgb, alpha) };
  }
  const r = buildTwinFreeRoadPaths(roads, twinFlags);
  const colors = featherVertexColors(r.positions, r.startIndices, bbox, rgb, alpha);
  const vertices = r.positions.length / 2;
  for (let p = 0; p < r.length; p++) {
    if (r.doubled[p] !== 1) continue;
    const to = p + 1 < r.length ? (r.startIndices[p + 1] as number) : vertices;
    for (let v = r.startIndices[p] as number; v < to; v++) colors[v * 4 + 3] = stackedAlpha(colors[v * 4 + 3] as number);
  }
  return { r, colors };
}

export function prepareRun(
  fullRoads: Roads,
  playback: FriendPlayback[],
  bbox?: BBox,
  onProgress?: (pct: number) => void,
  options: PrepareOptions = {},
): PreparedRun {
  onProgress?.(5);
  const scheme = options.scheme ?? "dark";
  const tokens = mapThemeTokens(scheme);
  const lite = options.lite === true;
  const roads = lite ? simplifyRoads(fullRoads, liteTolerance(bbox)) : fullRoads;
  const origin: [number, number, number] | undefined =
    lite && bbox ? [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2, 0] : undefined;
  const place = (positions: Float64Array) => (origin ? toOffsets(positions, [origin[0], origin[1]]) : positions);
  const at = origin ? { coordinateOrigin: origin } : {};

  const roadsData: BinaryPathData = options.skipRoads
    ? { length: 0, startIndices: new Uint32Array(0), ...at, attributes: {} }
    : (() => {
        const { r, colors: roadColors } = roadPaths(
          roads,
          bbox,
          tokens.roadsRgb,
          tokens.roadsAlpha,
          lite ? options.twinFlags : undefined,
        );
        return {
          length: r.length,
          startIndices: r.startIndices,
          ...at,
          attributes: {
            getPath: { value: place(r.positions), size: 2 },
            getColor: { value: roadColors, size: 4, normalized: true },
          },
        };
      })();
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
        ...at,
        attributes: {
          getPath: { value: place(tree.positions), size: 2 },
          getFilterValue: { value: tree.filterValues, size: 1 },
          getColor: { value: treeColors, size: 4, normalized: true },
        },
      },
      frontier: {
        length: frontier.length,
        ...at,
        attributes: {
          getPosition: { value: place(frontier.positions), size: 2 },
          getFilterValue: { value: frontier.filterValues, size: 2 },
          getFillColor: { value: frontierColors, size: 4, normalized: true },
        },
      },
    };
  });
  onProgress?.(100);
  return {
    scheme,
    roads: roadsData,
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
            getColor: { value: replaceRgb(oldRoadColor, nextTokens.roadsRgb, roadScale), size: 4, normalized: true },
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
                getColor: { value: replaceRgb(oldTreeColor, color), size: 4, normalized: true },
              },
            }
          : f.tree,
      frontier:
        oldFrontierColor instanceof Uint8Array
          ? {
              ...f.frontier,
              attributes: {
                ...f.frontier.attributes,
                getFillColor: { value: replaceRgb(oldFrontierColor, light), size: 4, normalized: true },
              },
            }
          : f.frontier,
    };
  });

  return { scheme, roads: nextRoads, friends };
}

/** A run with nothing to animate: the result's routes and pins are drawn from the result itself. */
export function emptyPreparedRun(scheme: ColorScheme = "dark"): PreparedRun {
  return {
    scheme,
    roads: { length: 0, startIndices: new Uint32Array([0]), attributes: {} },
    friends: [],
  };
}

/** Zero-copy view of paths `[start, end)` from a prepared BinaryPathData. */
export function slicePathData(data: BinaryPathData, start: number, end: number): BinaryPathData {
  const from = Math.max(0, Math.min(start, data.length));
  const to = Math.max(from, Math.min(end, data.length));
  const count = to - from;
  if (count === 0) {
    return {
      length: 0,
      startIndices: new Uint32Array(0),
      ...(data.coordinateOrigin ? { coordinateOrigin: data.coordinateOrigin } : {}),
      attributes: {},
    };
  }
  const pathAttr = data.attributes.getPath;
  const totalVertices = pathAttr ? Math.floor(pathAttr.value.length / pathAttr.size) : 0;
  const startVertex = data.startIndices[from] ?? 0;
  const endVertex = to < data.length ? (data.startIndices[to] ?? totalVertices) : totalVertices;
  const startIndices = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    startIndices[i] = (data.startIndices[from + i] ?? startVertex) - startVertex;
  }
  const attributes: Record<string, BinaryAttribute> = {};
  for (const [key, attr] of Object.entries(data.attributes)) {
    attributes[key] = {
      ...attr,
      value: attr.value.subarray(startVertex * attr.size, endVertex * attr.size),
    };
  }
  return {
    length: count,
    startIndices,
    ...(data.coordinateOrigin ? { coordinateOrigin: data.coordinateOrigin } : {}),
    attributes,
  };
}

/** Zero-copy view of points `[start, end)` from a prepared BinaryPointData. */
export function slicePointData(data: BinaryPointData, start: number, end: number): BinaryPointData {
  const from = Math.max(0, Math.min(start, data.length));
  const to = Math.max(from, Math.min(end, data.length));
  const count = to - from;
  if (count === 0) {
    return {
      length: 0,
      ...(data.coordinateOrigin ? { coordinateOrigin: data.coordinateOrigin } : {}),
      attributes: {},
    };
  }
  const attributes: Record<string, BinaryAttribute> = {};
  for (const [key, attr] of Object.entries(data.attributes)) {
    attributes[key] = {
      ...attr,
      value: attr.value.subarray(from * attr.size, to * attr.size),
    };
  }
  return {
    length: count,
    ...(data.coordinateOrigin ? { coordinateOrigin: data.coordinateOrigin } : {}),
    attributes,
  };
}
