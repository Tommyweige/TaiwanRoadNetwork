import type { Layer } from "@deck.gl/core";
import { DataFilterExtension } from "@deck.gl/extensions";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { lighten } from "../components/format";
import type { NearbyPlace, SolveOk } from "../types/api";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import {
  buildFrontierPoints,
  buildRoadPaths,
  buildTreePaths,
  frontierFilterRange,
  treeFilterRange,
} from "./binary";

type RGB = [number, number, number];

/** deck.gl binary data objects, built once per run; their identity must stay stable. */
interface BinaryPathData {
  length: number;
  startIndices: Uint32Array;
  attributes: Record<string, { value: Float64Array | Float32Array; size: number }>;
}
interface BinaryPointData {
  length: number;
  attributes: Record<string, { value: Float64Array | Float32Array; size: number }>;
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

export function prepareRun(roads: Roads, playback: FriendPlayback[]): PreparedRun {
  const r = buildRoadPaths(roads);
  return {
    roads: {
      length: r.length,
      startIndices: r.startIndices,
      attributes: { getPath: { value: r.positions, size: 2 } },
    },
    friends: playback.map((f) => {
      const tree = buildTreePaths(roads, f);
      const frontier = buildFrontierPoints(roads, f);
      return {
        friendId: f.friendId,
        color: lighten(f.color, 0),
        light: lighten(f.color, 0.45),
        tree: {
          length: tree.length,
          startIndices: tree.startIndices,
          attributes: {
            getPath: { value: tree.positions, size: 2 },
            getFilterValue: { value: tree.filterValues, size: 1 },
          },
        },
        frontier: {
          length: frontier.length,
          attributes: {
            getPosition: { value: frontier.positions, size: 2 },
            getFilterValue: { value: frontier.filterValues, size: 2 },
          },
        },
      };
    }),
  };
}

// Shared extension instances so layers are not re-initialised every frame.
const filter1 = new DataFilterExtension({ filterSize: 1 });
const filter2 = new DataFilterExtension({ filterSize: 2 });

const FONT = '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';

export interface SceneInput {
  run: PreparedRun;
  result: SolveOk;
  stepOf: (friendId: string) => number;
  finished: boolean;
  /** Text on the end-point marker once finished. */
  endLabel?: string;
}

/** Called every frame while playing; only filterRange values change between calls. */
export function buildLayers({ run, result, stepOf, finished, endLabel = "集合點" }: SceneInput): Layer[] {
  const layers: Layer[] = [
    new PathLayer({
      id: "roads",
      data: run.roads,
      _pathType: "open",
      getColor: [110, 110, 110, 150],
      getWidth: 1,
      widthUnits: "pixels",
      widthMinPixels: 1,
    }),
  ];

  // All trees under all frontiers, so no friend's search buries another's frontier.
  for (const f of run.friends) {
    layers.push(
      new PathLayer({
        id: `tree-${f.friendId}`,
        data: f.tree,
        _pathType: "open",
        getColor: [...f.color, 220],
        getWidth: 2.5,
        widthUnits: "pixels",
        extensions: [filter1],
        filterRange: treeFilterRange(stepOf(f.friendId)),
        // Dimmed once finished so the result paths stand out over overlapping searches.
        opacity: finished ? 0.35 : 1,
      }),
    );
  }
  for (const f of run.friends) {
    layers.push(
      new ScatterplotLayer({
        id: `frontier-${f.friendId}`,
        data: f.frontier,
        getFillColor: [...f.light, 230],
        getRadius: 3.5,
        radiusUnits: "pixels",
        extensions: [filter2],
        filterRange: frontierFilterRange(stepOf(f.friendId)),
      }),
    );
  }

  if (finished) layers.push(...resultLayers(result, endLabel));
  return layers;
}

function resultLayers(result: SolveOk, endLabel: string): Layer[] {
  const m = result.meeting;
  return [
    // White casing so each path stays visible over a search area of its own colour.
    new PathLayer({
      id: "final-paths-outline",
      data: result.friends,
      getPath: (d: SolveOk["friends"][number]) => d.path,
      getColor: [255, 255, 255, 255],
      getWidth: 11,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
    }),
    new PathLayer({
      id: "final-paths",
      data: result.friends,
      getPath: (d: SolveOk["friends"][number]) => d.path,
      getColor: (d: SolveOk["friends"][number]) => [...lighten(d.color, 0), 255],
      getWidth: 7,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
    }),
    new ScatterplotLayer<NearbyPlace>({
      id: "places",
      data: result.nearby_places,
      getPosition: (d) => [d.lon, d.lat],
      getFillColor: [255, 255, 255, 255],
      getLineColor: [30, 30, 30, 255],
      stroked: true,
      lineWidthUnits: "pixels",
      getLineWidth: 2,
      getRadius: 7,
      radiusUnits: "pixels",
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 200, 0, 255],
    }),
    new TextLayer<NearbyPlace>({
      id: "place-labels",
      data: result.nearby_places,
      getPosition: (d) => [d.lon, d.lat],
      getText: (d) => d.category,
      characterSet: "auto",
      fontFamily: FONT,
      getSize: 12,
      getPixelOffset: [0, -16],
      getColor: [20, 20, 20, 255],
      background: true,
      getBackgroundColor: [255, 255, 255, 220],
      backgroundPadding: [3, 1],
    }),
    new ScatterplotLayer({
      id: "meeting",
      data: [m],
      getPosition: (d: typeof m) => [d.lon, d.lat],
      getFillColor: [255, 215, 0, 255],
      getLineColor: [0, 0, 0, 255],
      stroked: true,
      getRadius: 13,
      radiusUnits: "pixels",
      lineWidthUnits: "pixels",
      getLineWidth: 4,
    }),
    new TextLayer({
      id: "meeting-label",
      data: [m],
      getPosition: (d: typeof m) => [d.lon, d.lat],
      getText: () => endLabel,
      characterSet: "auto",
      fontFamily: FONT,
      fontWeight: "bold",
      getSize: 15,
      getPixelOffset: [0, -26],
      getColor: [0, 0, 0, 255],
      background: true,
      getBackgroundColor: [255, 215, 0, 235],
      backgroundPadding: [5, 2],
    }),
  ];
}
