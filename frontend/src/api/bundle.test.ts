import { describe, expect, it } from "vitest";
import { decodeBundle, decodeRunBundles, playbackFromBundle, roadsFromBundle, unvarints } from "./bundle";
import { toPlayback, toRoads } from "./convert";
import fixture from "./fixtures/run_v2.json";
import { ApiError } from "./errors";
import type { PlaybackJson, RoadsJson } from "../types/api";

type Dtype = "f32" | "i32" | "u32" | "u8";
interface TestArray {
  name: string;
  dtype: Dtype;
  values: number[];
}

const align8 = (n: number) => Math.ceil(n / 8) * 8;
const width = (d: Dtype) => (d === "u8" ? 1 : 4);

/** Assemble a bundle by hand, following the v2 layout. `headerOverride` edits the header before writing. */
function buildBundle(
  meta: unknown,
  arrays: TestArray[],
  headerOverride?: (h: { meta: unknown; arrays: Record<string, unknown>[] }) => void,
): ArrayBuffer {
  const enc = new TextEncoder();
  // Offsets depend on the header length, which depends on the offsets: iterate until stable.
  let start = 0;
  let headerBytes: Uint8Array;
  let entries: Record<string, unknown>[];
  for (;;) {
    let off = start;
    entries = arrays.map((a) => {
      const e = { name: a.name, dtype: a.dtype, length: a.values.length, offset: off };
      off = align8(off + a.values.length * width(a.dtype));
      return e;
    });
    const header = { meta, arrays: entries };
    headerOverride?.(header);
    headerBytes = enc.encode(JSON.stringify(header));
    const newStart = align8(12 + headerBytes.length);
    if (newStart === start) break;
    start = newStart;
  }
  const last = arrays.length ? (entries[entries.length - 1] as { offset: number }).offset : start;
  const total = arrays.length
    ? last + (arrays[arrays.length - 1] as TestArray).values.length * width((arrays[arrays.length - 1] as TestArray).dtype)
    : start;
  const buf = new ArrayBuffer(Math.max(total, start));
  const u8 = new Uint8Array(buf);
  u8.set(enc.encode("TRNB"), 0);
  u8[4] = 2;
  const dv = new DataView(buf);
  dv.setUint32(8, headerBytes.length, true);
  u8.set(headerBytes, 12);
  let off = start;
  for (const a of arrays) {
    a.values.forEach((v, i) => {
      const p = off + i * width(a.dtype);
      if (a.dtype === "f32") dv.setFloat32(p, v, true);
      else if (a.dtype === "i32") dv.setInt32(p, v, true);
      else if (a.dtype === "u8") dv.setUint8(p, v);
      else dv.setUint32(p, v, true);
    });
    off = align8(off + a.values.length * width(a.dtype));
  }
  return buf;
}

function expectApiError(fn: () => unknown, pattern?: RegExp): void {
  let err: unknown;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(ApiError);
  const msg = (err as Error).message;
  expect(msg).toMatch(/[一-鿿]/);
  if (pattern) expect(msg).toMatch(pattern);
}

describe("decodeBundle", () => {
  it("reads meta, names, dtypes and values", () => {
    const buf = buildBundle({ kind: "x", n: 2 }, [
      { name: "f", dtype: "f32", values: [1.5, -2.25, 3] },
      { name: "i", dtype: "i32", values: [-1, 0, 7] },
      { name: "u", dtype: "u32", values: [0, 4294967295] },
      { name: "empty", dtype: "i32", values: [] },
    ]);
    const { meta, arrays } = decodeBundle(buf);
    expect(meta).toEqual({ kind: "x", n: 2 });
    expect([...arrays.keys()]).toEqual(["f", "i", "u", "empty"]);
    expect(arrays.get("f")).toBeInstanceOf(Float32Array);
    expect(arrays.get("i")).toBeInstanceOf(Int32Array);
    expect(arrays.get("u")).toBeInstanceOf(Uint32Array);
    expect(Array.from(arrays.get("f")!)).toEqual([1.5, -2.25, 3]);
    expect(Array.from(arrays.get("i")!)).toEqual([-1, 0, 7]);
    expect(Array.from(arrays.get("u")!)).toEqual([0, 4294967295]);
    expect(arrays.get("empty")!.length).toBe(0);
  });

  it("returns views over the input buffer instead of copies", () => {
    const buf = buildBundle({}, [
      { name: "i", dtype: "i32", values: [1, 2] },
      { name: "u", dtype: "u32", values: [3] },
    ]);
    const { arrays } = decodeBundle(buf);
    expect(arrays.get("i")!.buffer).toBe(buf);
    expect(arrays.get("u")!.buffer).toBe(buf);
  });

  it("decodes an exact hand-written byte example", () => {
    const header = '{"meta":{},"arrays":[{"name":"a","dtype":"i32","length":3,"offset":88}]}';
    expect(header.length).toBe(72); // header ends at 12 + 72 = 84, data aligned up to 88
    const bytes = new Uint8Array(100);
    bytes.set([0x54, 0x52, 0x4e, 0x42, 0x02, 0x00, 0x00, 0x00], 0); // "TRNB", v2, 0 0 0
    bytes.set([0x48, 0x00, 0x00, 0x00], 8); // H = 72 little-endian
    for (let i = 0; i < header.length; i++) bytes[12 + i] = header.charCodeAt(i);
    // bytes 84..87 are padding (zero)
    bytes.set([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0], 88);
    const { meta, arrays } = decodeBundle(bytes.buffer);
    expect(meta).toEqual({});
    expect(arrays.get("a")).toBeInstanceOf(Int32Array);
    expect(Array.from(arrays.get("a")!)).toEqual([1, 2, 3]);
  });

  it("rejects a wrong magic", () => {
    const buf = buildBundle({}, []);
    new Uint8Array(buf)[0] = 0x58;
    expectApiError(() => decodeBundle(buf));
  });

  it("rejects an unknown version", () => {
    const buf = buildBundle({}, []);
    new Uint8Array(buf)[4] = 1;
    expectApiError(() => decodeBundle(buf), /版本/);
  });

  it("rejects a buffer shorter than the fixed prefix", () => {
    expectApiError(() => decodeBundle(new ArrayBuffer(6)));
  });

  it("rejects a header length past the end of the buffer", () => {
    const buf = buildBundle({}, []);
    new DataView(buf).setUint32(8, 10_000, true);
    expectApiError(() => decodeBundle(buf));
  });

  it("rejects array data past the end of the buffer", () => {
    const buf = buildBundle({}, [{ name: "a", dtype: "i32", values: [1] }], (h) => {
      (h.arrays[0] as { length: number }).length = 1000;
    });
    expectApiError(() => decodeBundle(buf));
  });

  it("rejects an offset that is not a multiple of 8", () => {
    const buf = buildBundle({}, [{ name: "a", dtype: "i32", values: [1, 2, 3] }], (h) => {
      (h.arrays[0] as { offset: number }).offset += 4;
    });
    expectApiError(() => decodeBundle(buf), /8/);
  });

  it("rejects an unknown dtype", () => {
    const buf = buildBundle({}, [{ name: "a", dtype: "i32", values: [1] }], (h) => {
      (h.arrays[0] as { dtype: string }).dtype = "f64";
    });
    expectApiError(() => decodeBundle(buf), /f64/);
  });

  it("rejects a header that is not valid JSON", () => {
    const buf = buildBundle({}, []);
    new Uint8Array(buf)[12] = 0x7a; // replace the opening brace
    expectApiError(() => decodeBundle(buf));
  });

  it("rejects a header without an arrays list", () => {
    const buf = buildBundle({}, [], (h) => {
      delete (h as { arrays?: unknown }).arrays;
    });
    expectApiError(() => decodeBundle(buf));
  });
});

/** Bytes served by the backend for one run, and its JSON debug views (tests/test_api.py). */
const bytes = (b64: string): ArrayBuffer => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
};
const roadsBin = () => bytes(fixture.roadsBin);
const playbackBin = () => bytes(fixture.playbackBin);

/** Rewrite one array of a real bundle (re-encoded by hand). */
function editBundle(buf: ArrayBuffer, edit: (meta: Record<string, unknown>, arrays: TestArray[]) => TestArray[]) {
  const { meta, arrays } = decodeBundle(buf);
  const list: TestArray[] = [...arrays].map(([name, a]) => ({ name, dtype: "u8", values: Array.from(a) }));
  const m = { ...(meta as Record<string, unknown>) };
  return buildBundle(m, edit(m, list));
}

describe("unvarints", () => {
  it("reads zigzag LEB128 values and optional deltas", () => {
    // 0, -1, 1, 64, -65 as zigzag LEB128
    const b = Uint8Array.from([0, 1, 2, 0x80, 0x01, 0x81, 0x01]);
    expect(Array.from(unvarints(b))).toEqual([0, -1, 1, 64, -65]);
    expect(Array.from(unvarints(b, true))).toEqual([0, -1, 0, 64, -1]);
  });

  it("rejects a value cut off mid-way", () => {
    expectApiError(() => unvarints(Uint8Array.from([0x80])));
  });
});

describe("roadsFromBundle", () => {
  it("matches the backend's roads JSON (same 1e-6 degree grid)", () => {
    const got = roadsFromBundle(roadsBin());
    const want = toRoads(fixture.roads as RoadsJson);
    expect(Array.from(got.edgeFrom)).toEqual(Array.from(want.edgeFrom));
    expect(Array.from(got.edgeTo)).toEqual(Array.from(want.edgeTo));
    expect(Array.from(got.coordOffsets)).toEqual(Array.from(want.coordOffsets));
    for (const k of ["nodeLon", "nodeLat", "coords"] as const) {
      expect(got[k].length).toBe(want[k].length);
      got[k].forEach((v, i) => expect(Math.abs(v - (want[k][i] as number))).toBeLessThan(1e-9));
    }
    expect(got.nodeLon).toBeInstanceOf(Float64Array);
    expect(got.coords).toBeInstanceOf(Float64Array);
    expect(got.edgeFrom).toBeInstanceOf(Int32Array);
    expect(got.coordOffsets).toBeInstanceOf(Uint32Array);
  });

  it("rejects the wrong kind", () => {
    expectApiError(() => roadsFromBundle(playbackBin()), /路網/);
  });

  it("rejects a missing array", () => {
    const buf = editBundle(roadsBin(), (_m, a) => a.filter((x) => x.name !== "innerX"));
    expectApiError(() => roadsFromBundle(buf), /缺少 innerX/);
  });

  it("rejects an array with the wrong dtype", () => {
    const buf = editBundle(roadsBin(), (_m, a) =>
      a.map((x) => (x.name === "edgeFrom" ? { ...x, dtype: "u32" as const } : x)),
    );
    expectApiError(() => roadsFromBundle(buf), /edgeFrom/);
  });

  it("rejects a node count that does not match", () => {
    const buf = editBundle(roadsBin(), (m, a) => {
      m.nodes = (m.nodes as number) + 1;
      return a;
    });
    expectApiError(() => roadsFromBundle(buf));
  });

  it("rejects a twin pointing past the first edge", () => {
    const buf = editBundle(roadsBin(), (_m, a) =>
      a.map((x) => (x.name === "edgeTwin" ? { ...x, values: [2, ...x.values.slice(1)] } : x)),
    );
    expectApiError(() => roadsFromBundle(buf));
  });

  it("rejects missing shape points", () => {
    const buf = editBundle(roadsBin(), (_m, a) =>
      a.map((x) => (x.name === "innerX" ? { ...x, values: x.values.slice(1) } : x)),
    );
    expectApiError(() => roadsFromBundle(buf));
  });
});

describe("playbackFromBundle", () => {
  it("matches the backend's playback JSON, with steps and discovery rebuilt", () => {
    const got = playbackFromBundle(playbackBin(), roadsBin());
    const want = toPlayback(fixture.playback as PlaybackJson);
    expect(got.length).toBe(want.length);
    got.forEach((f, i) => {
      const w = want[i]!;
      expect([f.friendId, f.color, f.stepCount]).toEqual([w.friendId, w.color, w.stepCount]);
      for (const k of ["settleNode", "settleStep", "settlePredEdge", "discoverNode", "discoverStep"] as const) {
        expect(Array.from(f[k])).toEqual(Array.from(w[k]));
      }
      f.settleDist.forEach((d, j) => expect(Math.abs(d - (w.settleDist[j] as number))).toBeLessThanOrEqual(0.0005));
      expect(f.settleDist).toBeInstanceOf(Float64Array);
      expect(f.discoverNode).toBeInstanceOf(Int32Array);
    });
  });

  it("accepts a playback with no friends", () => {
    const buf = buildBundle({ kind: "playback", distScale: 1000, friends: [] }, []);
    expect(playbackFromBundle(buf, roadsBin())).toEqual([]);
  });

  it("rejects the wrong kind", () => {
    expectApiError(() => playbackFromBundle(roadsBin(), roadsBin()), /播放/);
  });

  it("rejects a meta without a friends list", () => {
    const buf = buildBundle({ kind: "playback", distScale: 1000 }, []);
    expectApiError(() => playbackFromBundle(buf, roadsBin()));
  });

  it("rejects a friend entry with missing fields", () => {
    const buf = editBundle(playbackBin(), (m, a) => {
      m.friends = [{ friendId: "a" }];
      return a;
    });
    expectApiError(() => playbackFromBundle(buf, roadsBin()));
  });

  it("rejects a missing array", () => {
    const buf = editBundle(playbackBin(), (_m, a) => a.filter((x) => x.name !== "1.settleDist"));
    expectApiError(() => playbackFromBundle(buf, roadsBin()), /缺少 1\.settleDist/);
  });

  it("rejects settle arrays of different lengths", () => {
    const buf = editBundle(playbackBin(), (_m, a) =>
      a.map((x) => (x.name === "0.settleDist" ? { ...x, values: [0] } : x)),
    );
    expectApiError(() => playbackFromBundle(buf, roadsBin()));
  });

  it("rejects a node index outside the roads", () => {
    const buf = editBundle(playbackBin(), (_m, a) =>
      a.map((x) => (x.name === "0.settleNode" ? { ...x, values: [200, ...x.values.slice(1)] } : x)),
    );
    expectApiError(() => playbackFromBundle(buf, roadsBin()));
  });
});

describe("decodeRunBundles", () => {
  it("decodes both bundles exactly like roadsFromBundle and playbackFromBundle", () => {
    const { roads, playback, twinFlags } = decodeRunBundles(roadsBin(), playbackBin());
    expect(roads).toEqual(roadsFromBundle(roadsBin()));
    expect(playback).toEqual(playbackFromBundle(playbackBin(), roadsBin()));
    expect(twinFlags.length).toBe(roads.edgeFrom.length);
  });

  it("flags each two-way road's copy and the edge it copies", () => {
    const { twinFlags } = decodeRunBundles(roadsBin(), playbackBin());
    const gaps = Array.from(unvarints(decodeBundle(roadsBin()).arrays.get("edgeTwin") as Uint8Array));
    expect(gaps.some((gap) => gap !== 0)).toBe(true);
    gaps.forEach((gap, e) => {
      if (gap !== 0) {
        expect(twinFlags[e]).toBe(1);
        expect(twinFlags[e - gap]).toBe(2);
      }
    });
  });
});
