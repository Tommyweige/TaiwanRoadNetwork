import { describe, expect, it } from "vitest";
import type { SolveOk } from "../types/api";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import { buildLayers, prepareRun } from "./layers";
import { meetingTitle, trimPath } from "./routeGeometry";

// 3 nodes, 2 edges: e0 = 0->1, e1 = 1->2
const roads: Roads = {
  nodeLon: Float64Array.from([0, 1, 2]),
  nodeLat: Float64Array.from([0, 0, 0]),
  edgeFrom: Int32Array.from([0, 1]),
  edgeTo: Int32Array.from([1, 2]),
  coordOffsets: Uint32Array.from([0, 2, 4]),
  coords: Float64Array.from([0, 0, 1, 0, 1, 0, 2, 0]),
};

function playback(friendId: string, color: string, source: number, other: number, edge: number): FriendPlayback {
  return {
    friendId,
    color,
    stepCount: 2,
    settleNode: Int32Array.from([source, other]),
    settleStep: Int32Array.from([1, 2]),
    settleDist: Float64Array.from([0, 1]),
    settlePredEdge: Int32Array.from([-1, edge]),
    discoverNode: Int32Array.from([source, other]),
    discoverStep: Int32Array.from([0, 1]),
  };
}

const run = prepareRun(roads, [playback("a", "#ff0000", 0, 1, 0), playback("b", "#0000ff", 2, 1, 1)]);

const result: SolveOk = {
  status: "ok",
  run_id: "r1",
  objective: "min_sum",
  region_bbox: [0, 0, 2, 0],
  meeting: { node_id: 1, lon: 1, lat: 0, county: null, district: null },
  total_distance_m: 2,
  max_distance_m: 1,
  tie_note: "",
  friends: ["a", "b"].map((id, i) => ({
    friend_id: id,
    name: id,
    color: i === 0 ? "#ff0000" : "#0000ff",
    snapped_lon: i * 2,
    snapped_lat: 0,
    snap_distance_m: 0,
    distance_m: 1,
    path: [
      [i * 2, 0],
      [1, 0],
    ],
    visited_nodes: 2,
    explored_edges: 1,
    execution_time_ms: 1,
  })),
  nearby_places: [{ place_id: 1, name: "店", category: "餐廳", lon: 1, lat: 0.001, distance_m: 100 }],
  notes: [],
};

type Props = Record<string, unknown>;
type Layers = ReturnType<typeof buildLayers>;

function layers(finished: boolean, reveal = 1, endLabel?: string): Layers {
  return buildLayers({ run, result, stepOf: () => 1, finished, reveal, endLabel });
}

function props(all: Layers, id: string): Props {
  const layer = all.find((l) => l.id === id);
  if (!layer) throw new Error(`no layer ${id}`);
  return layer.props as unknown as Props;
}

/** Applies a data accessor to every datum of a layer. */
function mapData<T>(all: Layers, id: string, accessor: string): T[] {
  const p = props(all, id);
  return (p.data as unknown[]).map((d) => (p[accessor] as (d: unknown) => T)(d));
}

const SEARCH = ["roads", "tree-a", "tree-b", "frontier-a", "frontier-b"];

describe("buildLayers order", () => {
  it("draws roads, then every tree, then every frontier while playing, with no result layers", () => {
    expect(layers(false).map((l) => l.id)).toEqual(SEARCH);
  });

  it("draws no routes, labels or meeting pin while not finished, whatever reveal is", () => {
    expect(layers(false, 1).map((l) => l.id)).toEqual(SEARCH);
    expect(layers(false, 0.5).map((l) => l.id)).toEqual(SEARCH);
  });

  it("stacks route glows, cores, places, the meeting pin, then labels once fully revealed", () => {
    expect(layers(true, 1).map((l) => l.id)).toEqual([
      ...SEARCH,
      "route-glow",
      "route-core",
      "places",
      "place-labels",
      "meeting-glow",
      "meeting",
      "route-labels",
      "meeting-label",
    ]);
  });

  it("shows nothing at the meeting point and no route labels while still revealing", () => {
    expect(layers(true, 0.5).map((l) => l.id)).toEqual([...SEARCH, "route-glow", "route-core", "places", "place-labels"]);
  });

  it("does not repeat the meeting pin's place name as a small place label once revealed", () => {
    const labelsOf = (all: Layers) =>
      (all.find((l) => l.id === "place-labels")?.props.data as { name: string }[]).map((p) => p.name);
    expect(labelsOf(layers(true, 0.5))).toEqual(["店"]);
    expect(labelsOf(layers(true, 1))).toEqual([]);
    expect(labelsOf(layers(true, 1, "終點"))).toEqual(["店"]);
  });
});

describe("buildLayers route draw-on", () => {
  it("draws only start points at reveal 0", () => {
    for (const id of ["route-glow", "route-core"]) {
      const paths = mapData<number[][]>(layers(true, 0), id, "getPath");
      for (const p of paths) expect(p.length).toBeLessThanOrEqual(1);
      expect(paths.flat()).toEqual([
        [0, 0],
        [2, 0],
      ]);
    }
  });

  it("draws complete paths at reveal 1", () => {
    for (const id of ["route-glow", "route-core"]) {
      expect(mapData(layers(true, 1), id, "getPath")).toEqual(result.friends.map((f) => f.path));
    }
  });

  it("draws a wide translucent additive glow under a narrow opaque core of the same colour", () => {
    const all = layers(true);
    const glow = props(all, "route-glow");
    const core = props(all, "route-core");
    for (const p of [glow, core]) expect(p).toMatchObject({ widthUnits: "pixels", capRounded: true, jointRounded: true });
    expect(glow.getWidth as number).toBeGreaterThan(core.getWidth as number);
    expect(glow.parameters).toMatchObject({ blendColorDstFactor: "one" });
    const glowColors = mapData<number[]>(all, "route-glow", "getColor");
    const coreColors = mapData<number[]>(all, "route-core", "getColor");
    expect(glowColors.map((c) => c.slice(0, 3))).toEqual(coreColors.map((c) => c.slice(0, 3)));
    expect(coreColors[0]?.slice(0, 3)).toEqual([255, 0, 0]);
    for (const c of glowColors) expect(c[3]).toBeLessThan(128);
    for (const c of coreColors) expect(c[3]).toBe(255);
  });
});

describe("buildLayers search fade", () => {
  const opacities = (all: Layers, prefix: string) =>
    all.filter((l) => l.id.startsWith(prefix)).map((l) => l.props.opacity as number);
  const playing = opacities(layers(false), "tree-");

  it("keeps the playing tree opacity whatever reveal is", () => {
    expect(playing).toHaveLength(2);
    for (const reveal of [0, 0.5, 1]) expect(opacities(layers(false, reveal), "tree-")).toEqual(playing);
  });

  it("starts the finished fade at the playing tree opacity", () => {
    expect(opacities(layers(true, 0), "tree-")).toEqual(playing);
  });

  it("removes settled roads once the routes are fully revealed (stacked trees saturate at low zoom)", () => {
    const trees = layers(true, 1).filter((l) => l.id.startsWith("tree-"));
    expect(trees).toHaveLength(2);
    for (const t of trees) {
      expect(t.props.opacity).toBe(0);
      expect(t.props.visible).toBe(false);
    }
  });

  it("keeps the trees visible while they fade", () => {
    for (const reveal of [0, 0.5]) {
      const trees = layers(true, reveal).filter((l) => l.id.startsWith("tree-"));
      for (const t of trees) expect(t.props.visible).toBe(true);
    }
  });

  it("fades the trees steadily as the reveal grows", () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map((r) => opacities(layers(true, r), "tree-")[0] as number);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1] as number);
  });

  it("hides the frontiers once finished but not while playing", () => {
    const visible = (all: Layers) => all.filter((l) => l.id.startsWith("frontier-")).map((l) => l.props.visible);
    for (const o of opacities(layers(false), "frontier-")) expect(o).toBeGreaterThan(0);
    expect(visible(layers(false))).toEqual([true, true]);
    for (const reveal of [0, 0.5, 1]) {
      const done = opacities(layers(true, reveal), "frontier-");
      expect(done).toHaveLength(2);
      for (const o of done) expect(o).toBe(0);
      expect(visible(layers(true, reveal))).toEqual([false, false]);
    }
  });
});

describe("buildLayers labels", () => {
  it("labels every route in its friend colour once fully revealed", () => {
    const all = layers(true, 1);
    expect(mapData<string>(all, "route-labels", "getText")).toHaveLength(2);
    expect(mapData<number[]>(all, "route-labels", "getColor").map((c) => c.slice(0, 3))).toEqual([
      [255, 0, 0],
      [0, 0, 255],
    ]);
    expect(props(all, "route-labels")).toMatchObject({ characterSet: "auto", background: true });
  });

  it("titles the meeting pin with meetingTitle by default", () => {
    expect(mapData(layers(true, 1), "meeting-label", "getText")).toEqual([meetingTitle(result)]);
  });

  it("titles the meeting pin with the given endLabel", () => {
    expect(mapData(layers(true, 1, "終點"), "meeting-label", "getText")).toEqual(["終點"]);
  });

  it("keeps nearby places pickable under the id the tooltip relies on", () => {
    expect(props(layers(true, 0.5), "places").pickable).toBe(true);
  });

  it("shows every label when no projection is given", () => {
    const all = layers(true, 1);
    expect(mapData(all, "route-labels", "getText")).toHaveLength(2);
    expect(mapData(all, "meeting-label", "getText")).toHaveLength(1);
  });

  it("drops a place label that would sit under the meeting label", () => {
    // Meeting at (1, 0) and the place at (1, 0.001) land 1px apart on screen.
    const project = ([lon, lat]: [number, number]): [number, number] => [lon * 1000, -lat * 1000];
    const all = buildLayers({ run, result, stepOf: () => 1, finished: true, reveal: 1, endLabel: "終點", project });
    expect(mapData(all, "meeting-label", "getText")).toEqual(["終點"]);
    expect(mapData(all, "place-labels", "getText")).toEqual([]);
  });

  it("keeps a place label far from every other label", () => {
    const project = ([lon, lat]: [number, number]): [number, number] => [lon * 1e6, -lat * 1e6];
    const all = buildLayers({ run, result, stepOf: () => 1, finished: true, reveal: 1, endLabel: "終點", project });
    expect(mapData(all, "place-labels", "getText")).toEqual(["店"]);
  });

  it("prefers the meeting label over route labels, and route labels over place labels", () => {
    // Meeting far away; both route labels stacked on one spot; the place hangs into the route label's chip.
    const project = ([lon, lat]: [number, number]): [number, number] =>
      lon === 1 && lat === 0 ? [1e6, 1e6] : lat === 0.001 ? [0, 30] : [0, 0];
    const all = buildLayers({ run, result, stepOf: () => 1, finished: true, reveal: 1, endLabel: "終點", project });
    expect(mapData(all, "meeting-label", "getText")).toEqual(["終點"]);
    expect(mapData(all, "route-labels", "getText")).toHaveLength(1);
    expect(mapData(all, "place-labels", "getText")).toEqual([]);

    // Meeting chip (centred 24px above its pin) reaches down over the route labels' chips.
    const stacked = ([lon, lat]: [number, number]): [number, number] =>
      lon === 1 && lat === 0 ? [0, 40] : lat === 0.001 ? [0, 30] : [0, 0];
    const all2 = buildLayers({ run, result, stepOf: () => 1, finished: true, reveal: 1, endLabel: "終點", project: stacked });
    expect(mapData(all2, "meeting-label", "getText")).toEqual(["終點"]);
    expect(mapData(all2, "route-labels", "getText")).toEqual([]);
  });

  it("draws route labels at 15px and the meeting label at 17px", () => {
    const all = layers(true, 1);
    expect(props(all, "route-labels")).toMatchObject({ getSize: 15, backgroundPadding: [7, 4] });
    expect(props(all, "meeting-label")).toMatchObject({ getSize: 17, backgroundPadding: [8, 4] });
  });

  it("hangs each route label below its midpoint, clear of the end markers", () => {
    const p = props(layers(true, 1), "route-labels");
    expect(p.getAlignmentBaseline).toBe("top");
    const raw = p.getPixelOffset;
    const offset = (typeof raw === "function" ? (raw as () => number[])() : raw) as number[];
    expect(offset[1]).toBeGreaterThanOrEqual(20);
  });
});

describe("overlapping searches", () => {
  it("adds settled roads and shifts each friend to a different side of the street", () => {
    const all = layers(false);
    const trees = all.filter((layer) => layer.id.startsWith("tree-"));
    expect(trees.map((layer) => (layer.props as { getOffset?: number }).getOffset)).toEqual([-0.5, 0.5]);
    for (const tree of trees) {
      expect(tree.props.parameters).toMatchObject({
        blendColorSrcFactor: "src-alpha",
        blendColorDstFactor: "one",
      });
    }
  });

  it("shifts the route cores the same way", () => {
    expect(mapData<number>(layers(true, 1), "route-core", "getOffset")).toEqual([-0.5, 0.5]);
  });

  it("hides the analysis roads once the routes are fully drawn", () => {
    expect(props(layers(false), "roads").visible).toBe(true);
    expect(props(layers(true, 0), "roads").visible).toBe(true);
    expect(props(layers(true, 1), "roads").visible).toBe(false);
    expect(props(layers(true, 1), "roads").opacity).toBe(0);
  });

  it("fades road colour toward the analysis boundary and keeps the centre", () => {
    const wide: Roads = {
      nodeLon: Float64Array.from([0, 0.4, 5, 5.1]),
      nodeLat: Float64Array.from([5, 5, 5, 5]),
      edgeFrom: Int32Array.from([0, 2]),
      edgeTo: Int32Array.from([1, 3]),
      coordOffsets: Uint32Array.from([0, 2, 4]),
      coords: Float64Array.from([0, 5, 0.4, 5, 5, 5, 5.1, 5]),
    };
    const prepared = prepareRun(wide, [], [0, 0, 10, 10]);
    expect(prepared.roads.length).toBe(2);
    expect(Array.from(prepared.roads.attributes.getPath?.value as Float64Array)).toEqual([
      0, 5, 0.4, 5, 5, 5, 5.1, 5,
    ]);
    const colors = prepared.roads.attributes.getColor?.value as Uint8Array;
    expect(colors[3]).toBeLessThan(8);
    expect(colors[11]).toBe(40);
  });

  it("fades a visited road that runs into the clip and keeps one in the centre solid", () => {
    const wide: Roads = {
      nodeLon: Float64Array.from([0, 0.4, 5, 5.1]),
      nodeLat: Float64Array.from([5, 5, 5, 5]),
      edgeFrom: Int32Array.from([0, 2]),
      edgeTo: Int32Array.from([1, 3]),
      coordOffsets: Uint32Array.from([0, 2, 4]),
      coords: Float64Array.from([0, 5, 0.4, 5, 5, 5, 5.1, 5]),
    };
    const prepared = prepareRun(
      wide,
      [
        {
          friendId: "a",
          color: "#ff00aa",
          stepCount: 3,
          settleNode: Int32Array.from([0, 1, 2]),
          settleStep: Int32Array.from([1, 2, 3]),
          settleDist: Float64Array.from([0, 1, 2]),
          settlePredEdge: Int32Array.from([-1, 0, 1]),
          discoverNode: Int32Array.from([0]),
          discoverStep: Int32Array.from([0]),
        },
      ],
      [0, 0, 10, 10],
    );
    const tree = prepared.friends[0]?.tree.attributes.getColor?.value as Uint8Array;
    expect(tree[3]).toBeLessThan(40);
    expect(tree[11]).toBe(255);
    expect(prepared.friends[0]?.tree.length).toBe(2);
    expect(Array.from(prepared.friends[0]?.tree.attributes.getPath?.value as Float64Array)).toEqual([
      0, 5, 0.4, 5, 5, 5, 5.1, 5,
    ]);
  });

  it("keeps a bent road as one path instead of a stack of separate pieces", () => {
    const bent: Roads = {
      nodeLon: Float64Array.from([0, 1, 2]),
      nodeLat: Float64Array.from([0, 0.4, 0]),
      edgeFrom: Int32Array.from([0]),
      edgeTo: Int32Array.from([2]),
      coordOffsets: Uint32Array.from([0, 3]),
      coords: Float64Array.from([121.56, 25.03, 121.565, 25.034, 121.57, 25.033]),
    };
    const prepared = prepareRun(bent, [], [121.5, 25.0, 121.6, 25.1]);
    expect(prepared.roads.length).toBe(1);
    expect(Array.from(prepared.roads.startIndices)).toEqual([0]);
    expect(Array.from(prepared.roads.attributes.getPath?.value as Float64Array)).toEqual([
      121.56, 25.03, 121.565, 25.034, 121.57, 25.033,
    ]);
  });
});

describe("additive blending", () => {
  // With source factor ONE, alpha and layer opacity are ignored: hidden or translucent glows still add full colour.
  it("weights every additive layer by source alpha so opacity is respected", () => {
    const all = layers(true, 1);
    for (const id of ["frontier-a", "frontier-b", "route-glow", "meeting-glow"]) {
      expect(props(all, id).parameters).toMatchObject({
        blend: true,
        blendColorOperation: "add",
        blendColorSrcFactor: "src-alpha",
        blendColorDstFactor: "one",
        blendAlphaOperation: "add",
        blendAlphaSrcFactor: "src-alpha",
        blendAlphaDstFactor: "one",
      });
    }
  });
});

describe("trimPath", () => {
  it("treats a NaN fraction as 0 and returns only the start point", () => {
    const path: [number, number][] = [
      [0, 0],
      [1, 0],
      [2, 0],
    ];
    expect(trimPath(path, Number.NaN)).toEqual([[0, 0]]);
  });
});
