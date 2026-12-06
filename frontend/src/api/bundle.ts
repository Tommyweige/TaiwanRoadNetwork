/**
 * Reader for the "array bundle" binary format, v2 (v1 plus the u8 dtype):
 *   bytes 0-3   ASCII "TRNB"
 *   byte  4     uint8 version = 2
 *   bytes 5-7   zero
 *   bytes 8-11  uint32 LE header length H
 *   bytes 12..12+H  UTF-8 JSON {"meta": {...}, "arrays": [{name, dtype, length, offset}]}
 *   array data, little-endian, each starting at an absolute offset that is a multiple of 8.
 */
import type { FriendPlayback } from "../types/playback";
import { TWIN_COPY, TWIN_KEPT, type Roads } from "../types/roads";
import { roadsProblem, type RoadsProblem } from "./convert";
import { ApiError } from "./errors";

export type BundleArray = Float32Array | Int32Array | Uint32Array | Uint8Array;
type Dtype = "f32" | "i32" | "u32" | "u8";

const MAGIC = "TRNB";
const VERSION = 2;
const PREFIX = 12;
const CTORS = { f32: Float32Array, i32: Int32Array, u32: Uint32Array, u8: Uint8Array } as const;

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

function bad(detail: string): never {
  throw new ApiError(`陣列包格式不正確：${detail}`);
}

export function decodeBundle(buf: ArrayBuffer): { meta: unknown; arrays: Map<string, BundleArray> } {
  if (buf.byteLength < PREFIX) bad("檔案長度不足");
  const u8 = new Uint8Array(buf);
  if (String.fromCharCode(u8[0]!, u8[1]!, u8[2]!, u8[3]!) !== MAGIC) bad("開頭標記不是 TRNB");
  if (u8[4] !== VERSION) bad(`不支援的版本 ${u8[4]}`);
  const headerLength = new DataView(buf).getUint32(8, true);
  if (PREFIX + headerLength > buf.byteLength) bad("標頭長度超過檔案長度");

  let header: unknown;
  try {
    header = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(u8.subarray(PREFIX, PREFIX + headerLength)),
    );
  } catch {
    bad("標頭不是有效的 JSON");
  }
  if (!isObject(header) || !Array.isArray(header.arrays)) bad("標頭缺少 arrays 清單");

  const arrays = new Map<string, BundleArray>();
  for (const entry of header.arrays as unknown[]) {
    if (!isObject(entry) || typeof entry.name !== "string") bad("陣列項目缺少名稱");
    const { name, dtype, length, offset } = entry;
    if (arrays.has(name)) bad(`陣列名稱重複：${name}`);
    if (typeof dtype !== "string" || !Object.hasOwn(CTORS, dtype)) {
      bad(`陣列 ${name} 的型別 ${String(dtype)} 不支援`);
    }
    if (!isCount(length) || !isCount(offset)) bad(`陣列 ${name} 的長度或位移不正確`);
    if (offset % 8 !== 0) bad(`陣列 ${name} 的位移不是 8 的倍數`);
    const size = CTORS[dtype as Dtype].BYTES_PER_ELEMENT;
    if (offset < PREFIX + headerLength || offset + length * size > buf.byteLength) {
      bad(`陣列 ${name} 超出檔案範圍`);
    }
    arrays.set(name, new CTORS[dtype as Dtype](buf, offset, length));
  }
  return { meta: header.meta, arrays };
}

/** Decode a bundle and check that its meta.kind matches; `what` names the data in error messages. */
type Fail = (detail: string) => never;

function decodeKind(buf: ArrayBuffer, kind: string, what: string) {
  const { meta, arrays } = decodeBundle(buf);
  const fail: Fail = (detail) => {
    throw new ApiError(`${what}格式不正確：${detail}`);
  };
  if (!isObject(meta) || meta.kind !== kind) fail(`類型應為 ${kind}`);
  const get = <D extends Dtype>(name: string, dtype: D): InstanceType<(typeof CTORS)[D]> => {
    const a = arrays.get(name);
    if (!a) fail(`缺少 ${name}`);
    if (!(a instanceof CTORS[dtype])) fail(`${name} 的型別應為 ${dtype}`);
    return a as InstanceType<(typeof CTORS)[D]>;
  };
  return { meta: meta as Record<string, unknown>, get, fail };
}

const ROADS_PROBLEMS: Record<RoadsProblem, string> = {
  nodeLengths: "nodeLon 和 nodeLat 長度不同",
  edgeLengths: "edgeFrom 和 edgeTo 長度不同",
  offsetCount: "coordOffsets 的長度應為邊數加一",
  offsetStart: "coordOffsets 必須從 0 開始",
  offsetOrder: "coordOffsets 不可遞減",
  offsetEnd: "coordOffsets 最後一個值和座標數量不符",
};

/**
 * Zigzag LEB128 varints (backend app/runcodec.py), optionally summed as deltas.
 * Values stay well inside 2^53, so plain numbers are exact.
 */
export function unvarints(bytes: Uint8Array, delta = false): Float64Array {
  let count = 0;
  for (let i = 0; i < bytes.length; i++) if ((bytes[i] as number) < 0x80) count++;
  if (bytes.length > 0 && (bytes[bytes.length - 1] as number) >= 0x80) {
    throw new ApiError("陣列包格式不正確：數字編碼不完整");
  }
  const out = new Float64Array(count);
  let k = 0;
  let z = 0;
  let scale = 1;
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] as number;
    z += (b & 0x7f) * scale;
    if (b < 0x80) {
      const v = z % 2 === 1 ? -(z + 1) / 2 : z / 2;
      sum = delta ? sum + v : v;
      out[k++] = sum;
      z = 0;
      scale = 1;
    } else {
      scale *= 128;
    }
  }
  return out;
}

/** Fast Int32 variant of `unvarints` avoiding an intermediate Float64Array copy. */
export function unvarintsInt32(bytes: Uint8Array, delta = false): Int32Array {
  let count = 0;
  for (let i = 0; i < bytes.length; i++) if ((bytes[i] as number) < 0x80) count++;
  if (bytes.length > 0 && (bytes[bytes.length - 1] as number) >= 0x80) {
    throw new ApiError("陣列包格式不正確：數字編碼不完整");
  }
  const out = new Int32Array(count);
  let k = 0;
  let z = 0;
  let shift = 0;
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] as number;
    z += (b & 0x7f) * (shift < 28 ? 1 << shift : 2 ** shift);
    if (b < 0x80) {
      const v = z % 2 === 1 ? -(z + 1) / 2 : z / 2;
      sum = delta ? sum + v : v;
      out[k++] = sum;
      z = 0;
      shift = 0;
    } else {
      shift += 7;
    }
  }
  return out;
}

const count = (x: unknown): number | null => (isCount(x) ? (x as number) : null);

/** Node and edge arrays of a roads bundle, without the geometry (what playback needs). */
function roadEdges(buf: ArrayBuffer) {
  const { meta, get, ...rest } = decodeKind(buf, "roads", "路網資料");
  const fail: Fail = rest.fail; // explicit type so `fail(...)` narrows below
  const nodes = count(meta.nodes);
  const edges = count(meta.edges);
  const origin = meta.origin;
  const unit = meta.unit;
  if (nodes === null || edges === null) fail("缺少節點或道路數量");
  if (!Array.isArray(origin) || origin.length !== 2 || typeof unit !== "number") fail("缺少座標原點");
  const edgeFrom = unvarintsInt32(get("edgeFrom", "u8"), true);
  const edgeTo = unvarintsInt32(get("edgeTo", "u8"), true);
  if (edgeFrom.length !== edges || edgeTo.length !== edges) fail(ROADS_PROBLEMS.edgeLengths);
  for (let e = 0; e < edges; e++) {
    const a = edgeFrom[e] as number;
    const b = edgeTo[e] as number;
    if (a < 0 || a >= nodes || b < 0 || b >= nodes) fail("道路端點超出節點範圍");
  }
  return { meta, get, fail, nodes, edges, edgeFrom, edgeTo, origin: origin as number[], unit };
}

function roadsFromEdgeMeta(edgeMeta: ReturnType<typeof roadEdges>): { roads: Roads; twinFlags: Uint8Array } {
  const { get, fail, nodes, edges, edgeFrom, edgeTo, origin, unit } = edgeMeta;
  const [ox, oy] = origin as [number, number];
  const nx = unvarintsInt32(get("nodeX", "u8"), true);
  const ny = unvarintsInt32(get("nodeY", "u8"), true);
  if (nx.length !== nodes || ny.length !== nodes) fail(ROADS_PROBLEMS.nodeLengths);
  const twinGap = unvarintsInt32(get("edgeTwin", "u8"));
  const innerCount = unvarintsInt32(get("innerCount", "u8"));
  const dx = unvarintsInt32(get("innerX", "u8"));
  const dy = unvarintsInt32(get("innerY", "u8"));
  if (twinGap.length !== edges) fail("edgeTwin 的長度應為道路數");

  // Pass 1: point count per edge (a twin has its twin's count).
  const coordOffsets = new Uint32Array(edges + 1);
  const twinFlags = new Uint8Array(edges);
  let own = 0;
  let twinPoints = 0;
  for (let e = 0; e < edges; e++) {
    const gap = twinGap[e] as number;
    let n: number;
    if (gap === 0) {
      if (own >= innerCount.length) fail("innerCount 不足");
      n = (innerCount[own++] as number) + 2;
    } else {
      if (gap < 0 || gap > e) fail("edgeTwin 指向不存在的道路");
      twinFlags[e] = TWIN_COPY;
      if (twinFlags[e - gap] === 0) twinFlags[e - gap] = TWIN_KEPT;
      n = (coordOffsets[e - gap + 1] as number) - (coordOffsets[e - gap] as number);
      twinPoints += n;
    }
    coordOffsets[e + 1] = (coordOffsets[e] as number) + n;
  }
  if (own !== innerCount.length) fail("innerCount 數量不符");
  const total = coordOffsets[edges] as number;
  if (total - 2 * own - twinPoints !== dx.length || dx.length !== dy.length) {
    fail("形狀點數量不符");
  }

  // Pass 2: integer grid points, then degrees.
  const qx = new Int32Array(total);
  const qy = new Int32Array(total);
  let p = 0;
  for (let e = 0; e < edges; e++) {
    const a = coordOffsets[e] as number;
    const b = coordOffsets[e + 1] as number;
    const gap = twinGap[e] as number;
    if (gap !== 0) {
      const ta = coordOffsets[e - gap] as number;
      for (let i = 0; i < b - a; i++) {
        qx[a + i] = qx[ta + (b - a) - 1 - i] as number;
        qy[a + i] = qy[ta + (b - a) - 1 - i] as number;
      }
      continue;
    }
    const f = edgeFrom[e] as number;
    let x = nx[f] as number;
    let y = ny[f] as number;
    qx[a] = x;
    qy[a] = y;
    for (let i = a + 1; i < b - 1; i++) {
      x += dx[p] as number;
      y += dy[p] as number;
      p++;
      qx[i] = x;
      qy[i] = y;
    }
    const t = edgeTo[e] as number;
    qx[b - 1] = nx[t] as number;
    qy[b - 1] = ny[t] as number;
  }
  const coords = new Float64Array(total * 2);
  for (let i = 0; i < total; i++) {
    coords[i * 2] = ox + (qx[i] as number) * unit;
    coords[i * 2 + 1] = oy + (qy[i] as number) * unit;
  }
  const nodeLon = new Float64Array(nodes);
  const nodeLat = new Float64Array(nodes);
  for (let i = 0; i < nodes; i++) {
    nodeLon[i] = ox + (nx[i] as number) * unit;
    nodeLat[i] = oy + (ny[i] as number) * unit;
  }
  const r = { nodeLon, nodeLat, edgeFrom, edgeTo, coordOffsets, coords };
  const problem = roadsProblem(r);
  if (problem) fail(ROADS_PROBLEMS[problem]);
  return { roads: r, twinFlags };
}

export function roadsFromBundle(buf: ArrayBuffer): Roads {
  return roadsFromEdgeMeta(roadEdges(buf)).roads;
}

/**
 * Playback arrays, with what the backend leaves out rebuilt: the k-th settled node's step
 * is k + 1, and first discoveries replay the expansion order. Expanding each settled node
 * but the last, out-edges in edge order, a node seen for the first time is discovered at
 * that step (the source at step 0).
 */
function playbackWithEdgeMeta(
  buf: ArrayBuffer,
  edgeMeta: { nodes: number; edges: number; edgeFrom: Int32Array; edgeTo: Int32Array },
): FriendPlayback[] {
  const { meta, get, ...rest } = decodeKind(buf, "playback", "播放資料");
  const fail: Fail = rest.fail; // explicit type so `fail(...)` narrows below
  if (!Array.isArray(meta.friends)) fail("缺少 friends 清單");
  const scale = meta.distScale;
  if (typeof scale !== "number" || !(scale > 0)) fail("缺少 distScale");
  const friends = meta.friends as unknown[];
  if (friends.length === 0) return [];
  const { nodes, edges, edgeFrom, edgeTo } = edgeMeta;

  // Out-edges per node in edge order (CSR by counting sort; stable).
  const start = new Int32Array(nodes + 1);
  for (let e = 0; e < edges; e++) {
    const k = (edgeFrom[e] as number) + 1;
    start[k] = (start[k] as number) + 1;
  }
  for (let i = 0; i < nodes; i++) start[i + 1] = (start[i + 1] as number) + (start[i] as number);
  const fill = start.slice(0, nodes);
  const out = new Int32Array(edges);
  for (let e = 0; e < edges; e++) {
    const u = edgeFrom[e] as number;
    const slot = fill[u] as number;
    out[slot] = e;
    fill[u] = slot + 1;
  }

  return friends.map((f, i) => {
    if (
      !isObject(f) ||
      typeof f.friendId !== "string" ||
      typeof f.color !== "string" ||
      !isCount(f.stepCount)
    ) {
      fail(`第 ${i} 位朋友的 friendId、color 或 stepCount 不正確`);
    }
    const settleNode = unvarintsInt32(get(`${i}.settleNode`, "u8"), true);
    const dist = unvarints(get(`${i}.settleDist`, "u8"), true);
    const pred = unvarintsInt32(get(`${i}.settlePredEdge`, "u8"), true);
    const n = settleNode.length;
    if (dist.length !== n || pred.length !== n) fail(`第 ${i} 位朋友的 settle 陣列長度不同`);
    const settleStep = new Int32Array(n);
    const settleDist = new Float64Array(n);
    const settlePredEdge = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      const node = settleNode[k] as number;
      if (node < 0 || node >= nodes) fail(`第 ${i} 位朋友的節點超出範圍`);
      settleStep[k] = k + 1;
      settleDist[k] = (dist[k] as number) / scale;
      settlePredEdge[k] = (pred[k] as number) - 1;
      if ((settlePredEdge[k] as number) >= edges) fail(`第 ${i} 位朋友的道路超出範圍`);
    }

    const seen = new Uint8Array(nodes);
    const discNode = new Int32Array(nodes);
    const discStep = new Int32Array(nodes);
    let discCount = 0;
    if (n > 0) {
      const first = settleNode[0] as number;
      seen[first] = 1;
      discNode[discCount] = first;
      discStep[discCount] = 0;
      discCount++;
    }
    for (let k = 0; k < n - 1; k++) {
      const u = settleNode[k] as number;
      for (let s = start[u] as number; s < (start[u + 1] as number); s++) {
        const v = edgeTo[out[s] as number] as number;
        if (seen[v] === 0) {
          seen[v] = 1;
          discNode[discCount] = v;
          discStep[discCount] = k + 1;
          discCount++;
        }
      }
    }
    return {
      friendId: f.friendId,
      color: f.color,
      stepCount: f.stepCount,
      settleNode,
      settleStep,
      settleDist,
      settlePredEdge,
      discoverNode: discNode.slice(0, discCount),
      discoverStep: discStep.slice(0, discCount),
    };
  });
}

/** `roadsBuf` is the same run's roads bundle. */
export function playbackFromBundle(buf: ArrayBuffer, roadsBuf: ArrayBuffer): FriendPlayback[] {
  return playbackWithEdgeMeta(buf, roadEdges(roadsBuf));
}

/**
 * Both bundles of a run, decoding the shared edge arrays once. `twinFlags` marks each
 * edge TWIN_COPY, TWIN_KEPT or 0 (one-way).
 */
export function decodeRunBundles(
  roadsBuf: ArrayBuffer,
  playbackBuf: ArrayBuffer,
): { roads: Roads; playback: FriendPlayback[]; twinFlags: Uint8Array } {
  const edgeMeta = roadEdges(roadsBuf);
  const { roads, twinFlags } = roadsFromEdgeMeta(edgeMeta);
  const playback = playbackWithEdgeMeta(playbackBuf, edgeMeta);
  return { roads, playback, twinFlags };
}
