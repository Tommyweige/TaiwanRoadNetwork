import { describe, expect, it } from "vitest";
import { decodeBundle, playbackFromBundle, roadsFromBundle } from "./bundle";
import { toPlayback, toRoads } from "./convert";
import { ApiError } from "./errors";
import type { FriendPlaybackJson, RoadsJson } from "../types/api";

type Dtype = "f32" | "i32" | "u32";
interface TestArray {
  name: string;
  dtype: Dtype;
  values: number[];
}

const align8 = (n: number) => Math.ceil(n / 8) * 8;

/** Assemble a bundle by hand, following the v1 layout. `headerOverride` edits the header before writing. */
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
      off = align8(off + a.values.length * 4);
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
    ? last + (arrays[arrays.length - 1] as TestArray).values.length * 4
    : start;
  const buf = new ArrayBuffer(Math.max(total, start));
  const u8 = new Uint8Array(buf);
  u8.set(enc.encode("TRNB"), 0);
  u8[4] = 1;
  const dv = new DataView(buf);
  dv.setUint32(8, headerBytes.length, true);
  u8.set(headerBytes, 12);
  let off = start;
  for (const a of arrays) {
    a.values.forEach((v, i) => {
      const p = off + i * 4;
      if (a.dtype === "f32") dv.setFloat32(p, v, true);
      else if (a.dtype === "i32") dv.setInt32(p, v, true);
      else dv.setUint32(p, v, true);
    });
    off = align8(off + a.values.length * 4);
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
    bytes.set([0x54, 0x52, 0x4e, 0x42, 0x01, 0x00, 0x00, 0x00], 0); // "TRNB", v1, 0 0 0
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
    new Uint8Array(buf)[4] = 2;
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

const roadsJson: RoadsJson = {
  nodes: { lon: [121.0, 121.1, 121.2], lat: [25.0, 25.1, 25.2] },
  edges: {
    from_index: [0, 1],
    to_index: [1, 2],
    coord_offsets: [0, 2, 5],
    coords: [121.0, 25.0, 121.1, 25.1, 121.1, 25.1, 121.15, 25.15, 121.2, 25.2],
  },
};

/** f32 rounding, so the JSON path sees the same numbers the bundle carries. */
const f32 = (xs: number[]) => Array.from(Float32Array.from(xs));

function roadsArrays(j: RoadsJson): TestArray[] {
  return [
    { name: "nodeLon", dtype: "f32", values: j.nodes.lon },
    { name: "nodeLat", dtype: "f32", values: j.nodes.lat },
    { name: "edgeFrom", dtype: "i32", values: j.edges.from_index },
    { name: "edgeTo", dtype: "i32", values: j.edges.to_index },
    { name: "coordOffsets", dtype: "u32", values: j.edges.coord_offsets },
    { name: "coords", dtype: "f32", values: j.edges.coords },
  ];
}

function roadsBundle(edit?: (arrays: TestArray[]) => TestArray[]): ArrayBuffer {
  const arrays = roadsArrays(roadsJson);
  return buildBundle({ kind: "roads" }, edit ? edit(arrays) : arrays);
}

function replace(arrays: TestArray[], name: string, patch: Partial<TestArray>): TestArray[] {
  return arrays.map((a) => (a.name === name ? { ...a, ...patch } : a));
}

describe("roadsFromBundle", () => {
  it("matches toRoads on the same data", () => {
    const fromBundle = roadsFromBundle(roadsBundle());
    const fromJson = toRoads({
      nodes: { lon: f32(roadsJson.nodes.lon), lat: f32(roadsJson.nodes.lat) },
      edges: { ...roadsJson.edges, coords: f32(roadsJson.edges.coords) },
    });
    expect(fromBundle).toEqual(fromJson);
    expect(fromBundle.nodeLon).toBeInstanceOf(Float64Array);
    expect(fromBundle.coords).toBeInstanceOf(Float64Array);
    expect(fromBundle.edgeFrom).toBeInstanceOf(Int32Array);
    expect(fromBundle.coordOffsets).toBeInstanceOf(Uint32Array);
  });

  it("rejects the wrong kind", () => {
    const buf = buildBundle({ kind: "playback", friends: [] }, roadsArrays(roadsJson));
    expectApiError(() => roadsFromBundle(buf), /路網/);
  });

  it("rejects a missing array", () => {
    const buf = roadsBundle((a) => a.filter((x) => x.name !== "coords"));
    expectApiError(() => roadsFromBundle(buf), /缺少 coords/);
  });

  it("rejects an array with the wrong dtype", () => {
    const buf = roadsBundle((a) => replace(a, "edgeFrom", { dtype: "u32" }));
    expectApiError(() => roadsFromBundle(buf), /edgeFrom/);
  });

  it("rejects mismatched node arrays", () => {
    const buf = roadsBundle((a) => replace(a, "nodeLat", { values: [25] }));
    expectApiError(() => roadsFromBundle(buf));
  });

  it("rejects mismatched edge endpoint arrays", () => {
    const buf = roadsBundle((a) => replace(a, "edgeTo", { values: [1] }));
    expectApiError(() => roadsFromBundle(buf));
  });

  it("rejects offsets that do not have n_edges + 1 entries", () => {
    const buf = roadsBundle((a) => replace(a, "coordOffsets", { values: [0, 5] }));
    expectApiError(() => roadsFromBundle(buf));
  });

  it("rejects offsets that do not start at 0", () => {
    const buf = roadsBundle((a) => replace(a, "coordOffsets", { values: [1, 2, 5] }));
    expectApiError(() => roadsFromBundle(buf));
  });

  it("rejects decreasing offsets", () => {
    const buf = roadsBundle((a) =>
      replace(replace(a, "coordOffsets", { values: [0, 3, 2] }), "coords", {
        values: roadsJson.edges.coords.slice(0, 4),
      }),
    );
    expectApiError(() => roadsFromBundle(buf));
  });

  it("rejects a last offset that does not match the coordinate count", () => {
    const buf = roadsBundle((a) => replace(a, "coordOffsets", { values: [0, 2, 4] }));
    expectApiError(() => roadsFromBundle(buf));
  });
});

const friendA: FriendPlaybackJson = {
  friendId: "a",
  color: "#ff0000",
  stepCount: 2,
  settleNode: [0, 1],
  settleStep: [1, 2],
  settleDist: [0, 12.5],
  settlePredEdge: [-1, 0],
  discoverNode: [0, 1],
  discoverStep: [0, 1],
};
const friendB: FriendPlaybackJson = {
  friendId: "b",
  color: "#00ff00",
  stepCount: 3,
  settleNode: [2, 1, 0],
  settleStep: [1, 2, 3],
  settleDist: [0, 7.1, 20.3],
  settlePredEdge: [-1, 1, 0],
  discoverNode: [2, 1, 0, 3],
  discoverStep: [0, 1, 2, 2],
};

function friendArrays(i: number, f: FriendPlaybackJson): TestArray[] {
  return [
    { name: `${i}.settleNode`, dtype: "i32", values: f.settleNode },
    { name: `${i}.settleStep`, dtype: "i32", values: f.settleStep },
    { name: `${i}.settleDist`, dtype: "f32", values: f.settleDist },
    { name: `${i}.settlePredEdge`, dtype: "i32", values: f.settlePredEdge },
    { name: `${i}.discoverNode`, dtype: "i32", values: f.discoverNode },
    { name: `${i}.discoverStep`, dtype: "i32", values: f.discoverStep },
  ];
}

const friendMeta = (f: FriendPlaybackJson) => ({
  friendId: f.friendId,
  color: f.color,
  stepCount: f.stepCount,
});

function playbackBundle(edit?: (arrays: TestArray[]) => TestArray[]): ArrayBuffer {
  const arrays = [...friendArrays(0, friendA), ...friendArrays(1, friendB)];
  return buildBundle(
    { kind: "playback", friends: [friendMeta(friendA), friendMeta(friendB)] },
    edit ? edit(arrays) : arrays,
  );
}

describe("playbackFromBundle", () => {
  it("matches toPlayback on the same data", () => {
    const fromBundle = playbackFromBundle(playbackBundle());
    const fromJson = toPlayback({
      friends: [friendA, friendB].map((f) => ({ ...f, settleDist: f32(f.settleDist) })),
    });
    expect(fromBundle).toEqual(fromJson);
    expect(fromBundle[1]!.settleDist).toBeInstanceOf(Float64Array);
    expect(fromBundle[1]!.discoverNode).toBeInstanceOf(Int32Array);
  });

  it("accepts a playback with no friends", () => {
    expect(playbackFromBundle(buildBundle({ kind: "playback", friends: [] }, []))).toEqual([]);
  });

  it("rejects the wrong kind", () => {
    const buf = buildBundle({ kind: "roads" }, roadsArrays(roadsJson));
    expectApiError(() => playbackFromBundle(buf), /播放/);
  });

  it("rejects a meta without a friends list", () => {
    expectApiError(() => playbackFromBundle(buildBundle({ kind: "playback" }, [])));
  });

  it("rejects a friend entry with missing fields", () => {
    const buf = buildBundle({ kind: "playback", friends: [{ friendId: "a" }] }, friendArrays(0, friendA));
    expectApiError(() => playbackFromBundle(buf));
  });

  it("rejects a missing array", () => {
    const buf = playbackBundle((a) => a.filter((x) => x.name !== "1.discoverStep"));
    expectApiError(() => playbackFromBundle(buf), /缺少 1\.discoverStep/);
  });

  it("rejects an array with the wrong dtype", () => {
    const buf = playbackBundle((a) => replace(a, "0.settleDist", { dtype: "i32" }));
    expectApiError(() => playbackFromBundle(buf), /0\.settleDist/);
  });

  it("rejects settle arrays of different lengths", () => {
    const buf = playbackBundle((a) => replace(a, "0.settleDist", { values: [0] }));
    expectApiError(() => playbackFromBundle(buf));
  });

  it("rejects discover arrays of different lengths", () => {
    const buf = playbackBundle((a) => replace(a, "1.discoverStep", { values: [0] }));
    expectApiError(() => playbackFromBundle(buf));
  });
});
