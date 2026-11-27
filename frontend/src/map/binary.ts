/**
 * Builds deck.gl binary attributes once per run. Playback then only changes
 * DataFilterExtension ranges (GPU uniforms), never these arrays.
 */
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";

/** Settle step for nodes that are never settled (exactly representable in float32). */
export const NEVER_STEP = 1e9;

export interface BinaryPaths {
  length: number;
  /** Vertex index where each path starts (one per path). */
  startIndices: Uint32Array;
  /** Flat lon, lat per vertex. */
  positions: Float64Array;
}

export interface FilteredPaths extends BinaryPaths {
  /** One filter value per vertex (deck.gl binary path attributes are per vertex). */
  filterValues: Float32Array;
}

export interface FilteredPoints {
  length: number;
  positions: Float64Array;
  /** Two values per point: (discoverStep, settleStep). */
  filterValues: Float32Array;
}

export function buildRoadPaths(roads: Roads): BinaryPaths {
  const n = roads.edgeFrom.length;
  return { length: n, startIndices: roads.coordOffsets.subarray(0, n), positions: roads.coords };
}

/** Each settled node's predecessor edge, filterable by the step the node was settled. */
export function buildTreePaths(roads: Roads, f: FriendPlayback): FilteredPaths {
  const nEdges = roads.edgeFrom.length;
  const off = roads.coordOffsets;
  let paths = 0;
  let vertices = 0;
  for (const e of f.settlePredEdge) {
    if (e < 0) continue;
    if (e >= nEdges) throw new RangeError(`predecessor edge ${e} outside ${nEdges} edges`);
    paths++;
    vertices += (off[e + 1] as number) - (off[e] as number);
  }

  const startIndices = new Uint32Array(paths);
  const positions = new Float64Array(vertices * 2);
  const filterValues = new Float32Array(vertices);
  let p = 0;
  let v = 0;
  for (let i = 0; i < f.settlePredEdge.length; i++) {
    const e = f.settlePredEdge[i] as number;
    if (e < 0) continue;
    const a = off[e] as number;
    const b = off[e + 1] as number;
    startIndices[p++] = v;
    positions.set(roads.coords.subarray(a * 2, b * 2), v * 2);
    filterValues.fill(f.settleStep[i] as number, v, v + (b - a));
    v += b - a;
  }
  return { length: paths, startIndices, positions, filterValues };
}

/** Every discovered node, filterable by (discoverStep, settleStep). */
export function buildFrontierPoints(roads: Roads, f: FriendPlayback): FilteredPoints {
  const settleStepOf = new Map<number, number>();
  for (let i = 0; i < f.settleNode.length; i++) {
    settleStepOf.set(f.settleNode[i] as number, f.settleStep[i] as number);
  }
  const n = f.discoverNode.length;
  const positions = new Float64Array(n * 2);
  const filterValues = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const node = f.discoverNode[i] as number;
    positions[i * 2] = roads.nodeLon[node] as number;
    positions[i * 2 + 1] = roads.nodeLat[node] as number;
    filterValues[i * 2] = f.discoverStep[i] as number;
    filterValues[i * 2 + 1] = settleStepOf.get(node) ?? NEVER_STEP;
  }
  return { length: n, positions, filterValues };
}

export function treeFilterRange(step: number): [number, number] {
  return [0, step];
}

/** Discovered by `step` and settled strictly after it. Steps are integers, so +0.5 is exact. */
export function frontierFilterRange(step: number): [[number, number], [number, number]] {
  return [
    [0, step],
    [step + 0.5, NEVER_STEP * 2],
  ];
}
