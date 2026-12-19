/**
 * Builds deck.gl binary attributes once per run. Playback then only changes
 * DataFilterExtension ranges (GPU uniforms), never these arrays.
 */
import type { FriendPlayback } from "../types/playback";
import { TWIN_COPY, TWIN_KEPT, type Roads } from "../types/roads";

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

export interface TwinFreePaths extends BinaryPaths {
  /** Per path: 1 when it also stands for its twin, so it should look like two stacked lines. */
  doubled: Uint8Array;
}

/** Road paths with each two-way road drawn once instead of twice on top of itself. */
export function buildTwinFreeRoadPaths(roads: Roads, twinFlags: Uint8Array): TwinFreePaths {
  const nEdges = roads.edgeFrom.length;
  const off = roads.coordOffsets;
  let paths = 0;
  let vertices = 0;
  for (let e = 0; e < nEdges; e++) {
    if (twinFlags[e] === TWIN_COPY) continue;
    paths++;
    vertices += (off[e + 1] as number) - (off[e] as number);
  }
  const startIndices = new Uint32Array(paths);
  const positions = new Float64Array(vertices * 2);
  const doubled = new Uint8Array(paths);
  let p = 0;
  let v = 0;
  for (let e = 0; e < nEdges; e++) {
    if (twinFlags[e] === TWIN_COPY) continue;
    const a = off[e] as number;
    const b = off[e + 1] as number;
    doubled[p] = twinFlags[e] === TWIN_KEPT ? 1 : 0;
    startIndices[p++] = v;
    positions.set(roads.coords.subarray(a * 2, b * 2), v * 2);
    v += b - a;
  }
  return { length: paths, startIndices, positions, doubled };
}

/**
 * The same edges with fewer shape points: Douglas-Peucker on each edge within `tolDeg`,
 * end points always kept, so edge ids (tree predecessors, twins) still index it.
 */
export function simplifyRoads(roads: Roads, tolDeg: number): Roads {
  if (!(tolDeg > 0)) return roads;
  const nEdges = roads.edgeFrom.length;
  const off = roads.coordOffsets;
  const src = roads.coords;
  let longest = 0;
  for (let e = 0; e < nEdges; e++) longest = Math.max(longest, (off[e + 1] as number) - (off[e] as number));
  const keep = new Uint8Array(longest);
  const stack = new Int32Array(longest * 2);
  const tolSq = tolDeg * tolDeg;
  const coordOffsets = new Uint32Array(nEdges + 1);
  const coords = new Float64Array(src.length);
  let out = 0;
  for (let e = 0; e < nEdges; e++) {
    const a = off[e] as number;
    const n = (off[e + 1] as number) - a;
    keep.fill(0, 0, n);
    keep[0] = 1;
    keep[n - 1] = 1;
    let top = 0;
    if (n > 2) {
      stack[top++] = 0;
      stack[top++] = n - 1;
    }
    while (top > 0) {
      const hi = stack[--top] as number;
      const lo = stack[--top] as number;
      const ax = src[(a + lo) * 2] as number;
      const ay = src[(a + lo) * 2 + 1] as number;
      const dx = (src[(a + hi) * 2] as number) - ax;
      const dy = (src[(a + hi) * 2 + 1] as number) - ay;
      const lenSq = dx * dx + dy * dy;
      let worst = -1;
      let worstSq = tolSq;
      for (let i = lo + 1; i < hi; i++) {
        const px = (src[(a + i) * 2] as number) - ax;
        const py = (src[(a + i) * 2 + 1] as number) - ay;
        const t = lenSq > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq)) : 0;
        const ex = px - t * dx;
        const ey = py - t * dy;
        const dSq = ex * ex + ey * ey;
        if (dSq > worstSq) {
          worstSq = dSq;
          worst = i;
        }
      }
      if (worst < 0) continue;
      keep[worst] = 1;
      if (worst - lo > 1) {
        stack[top++] = lo;
        stack[top++] = worst;
      }
      if (hi - worst > 1) {
        stack[top++] = worst;
        stack[top++] = hi;
      }
    }
    coordOffsets[e] = out;
    for (let i = 0; i < n; i++) {
      if (keep[i] !== 1) continue;
      coords[out * 2] = src[(a + i) * 2] as number;
      coords[out * 2 + 1] = src[(a + i) * 2 + 1] as number;
      out++;
    }
  }
  coordOffsets[nEdges] = out;
  return { ...roads, coordOffsets, coords: coords.slice(0, out * 2) };
}

/** Flat lon, lat relative to `origin`, for deck.gl's LNGLAT_OFFSETS (32-bit, no 64-bit split). */
export function toOffsets(positions: Float64Array, origin: readonly [number, number]): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 2) {
    out[i] = (positions[i] as number) - origin[0];
    out[i + 1] = (positions[i + 1] as number) - origin[1];
  }
  return out;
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
  const settleStepOf = new Int32Array(roads.nodeLon.length).fill(-1);
  for (let i = 0; i < f.settleNode.length; i++) {
    settleStepOf[f.settleNode[i] as number] = f.settleStep[i] as number;
  }
  const n = f.discoverNode.length;
  const positions = new Float64Array(n * 2);
  const filterValues = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const node = f.discoverNode[i] as number;
    positions[i * 2] = roads.nodeLon[node] as number;
    positions[i * 2 + 1] = roads.nodeLat[node] as number;
    filterValues[i * 2] = f.discoverStep[i] as number;
    const settled = settleStepOf[node] as number;
    filterValues[i * 2 + 1] = settled >= 0 ? settled : NEVER_STEP;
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
