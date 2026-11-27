/**
 * Reader for the "array bundle" binary format, v1:
 *   bytes 0-3   ASCII "TRNB"
 *   byte  4     uint8 version = 1
 *   bytes 5-7   zero
 *   bytes 8-11  uint32 LE header length H
 *   bytes 12..12+H  UTF-8 JSON {"meta": {...}, "arrays": [{name, dtype, length, offset}]}
 *   array data, little-endian, each starting at an absolute offset that is a multiple of 8.
 */
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { roadsProblem, sameLength, type RoadArrays, type RoadsProblem } from "./convert";
import { ApiError } from "./errors";

export type BundleArray = Float32Array | Int32Array | Uint32Array;
type Dtype = "f32" | "i32" | "u32";

const MAGIC = "TRNB";
const VERSION = 1;
const PREFIX = 12;
const CTORS = { f32: Float32Array, i32: Int32Array, u32: Uint32Array } as const;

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
    if (offset < PREFIX + headerLength || offset + length * 4 > buf.byteLength) {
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

export function roadsFromBundle(buf: ArrayBuffer): Roads {
  const { get, fail } = decodeKind(buf, "roads", "路網資料");
  const r: RoadArrays = {
    nodeLon: get("nodeLon", "f32"),
    nodeLat: get("nodeLat", "f32"),
    edgeFrom: get("edgeFrom", "i32"),
    edgeTo: get("edgeTo", "i32"),
    coordOffsets: get("coordOffsets", "u32"),
    coords: get("coords", "f32"),
  };
  const problem = roadsProblem(r);
  if (problem) fail(ROADS_PROBLEMS[problem]);
  return {
    nodeLon: Float64Array.from(r.nodeLon),
    nodeLat: Float64Array.from(r.nodeLat),
    edgeFrom: r.edgeFrom as Int32Array,
    edgeTo: r.edgeTo as Int32Array,
    coordOffsets: r.coordOffsets as Uint32Array,
    coords: Float64Array.from(r.coords),
  };
}

export function playbackFromBundle(buf: ArrayBuffer): FriendPlayback[] {
  const { meta, get, ...rest } = decodeKind(buf, "playback", "播放資料");
  const fail: Fail = rest.fail; // explicit type so `fail(...)` narrows below
  if (!Array.isArray(meta.friends)) fail("缺少 friends 清單");
  return (meta.friends as unknown[]).map((f, i) => {
    if (
      !isObject(f) ||
      typeof f.friendId !== "string" ||
      typeof f.color !== "string" ||
      !isCount(f.stepCount)
    ) {
      fail(`第 ${i} 位朋友的 friendId、color 或 stepCount 不正確`);
    }
    const settleNode = get(`${i}.settleNode`, "i32");
    const settleStep = get(`${i}.settleStep`, "i32");
    const settleDist = get(`${i}.settleDist`, "f32");
    const settlePredEdge = get(`${i}.settlePredEdge`, "i32");
    const discoverNode = get(`${i}.discoverNode`, "i32");
    const discoverStep = get(`${i}.discoverStep`, "i32");
    if (!sameLength(settleNode, settleStep, settleDist, settlePredEdge)) {
      fail(`第 ${i} 位朋友的 settle 陣列長度不同`);
    }
    if (!sameLength(discoverNode, discoverStep)) fail(`第 ${i} 位朋友的 discover 陣列長度不同`);
    return {
      friendId: f.friendId,
      color: f.color,
      stepCount: f.stepCount,
      settleNode,
      settleStep,
      settleDist: Float64Array.from(settleDist),
      settlePredEdge,
      discoverNode,
      discoverStep,
    };
  });
}
