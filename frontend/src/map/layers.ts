import type { Layer } from "@deck.gl/core";
import { DataFilterExtension, PathStyleExtension } from "@deck.gl/extensions";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { lighten } from "../components/format";
import type { FriendResult, SolveOk } from "../types/api";
import type { FriendPlayback } from "../types/playback";
import type { Roads } from "../types/roads";
import {
  buildFrontierPoints,
  buildRoadPaths,
  buildTreePaths,
  frontierFilterRange,
  treeFilterRange,
} from "./binary";
import { labelBox, placeLabels, type LabelCandidate, type LabelSpec } from "./labelPlacement";
import { meetingTitle, routeLabels, trimPath, type LonLat, type RouteLabel } from "./routeGeometry";
import { featherPoints, featherVertexColors, friendOffsets, type BBox } from "./searchStyle";

type RGB = [number, number, number];

/** deck.gl binary data objects, built once per run; their identity must stay stable. */
interface BinaryPathData {
  length: number;
  startIndices: Uint32Array;
  attributes: Record<string, { value: Float64Array | Float32Array | Uint8Array; size: number }>;
}
interface BinaryPointData {
  length: number;
  attributes: Record<string, { value: Float64Array | Float32Array | Uint8Array; size: number }>;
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

export function prepareRun(
  roads: Roads,
  playback: FriendPlayback[],
  bbox?: BBox,
  onProgress?: (pct: number) => void,
): PreparedRun {
  onProgress?.(5);
  const r = buildRoadPaths(roads);
  const roadColors = featherVertexColors(r.positions, r.startIndices, bbox, [90, 110, 140], 40);
  onProgress?.(15);
  const friends = playback.map((f, index) => {
    const color = lighten(f.color, 0);
    const light = lighten(f.color, 0.45);
    const tree = buildTreePaths(roads, f);
    const frontier = buildFrontierPoints(roads, f);
    const treeColors = featherVertexColors(tree.positions, tree.startIndices, bbox, color, 255);
    const frontierColors = featherPoints(frontier.positions, light, 220, bbox);
    if (playback.length > 0) {
      onProgress?.(15 + Math.round(((index + 1) / playback.length) * 80));
    }
    return {
      friendId: f.friendId,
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

// Shared extension instances so layers are not re-initialised every frame.
const filter1 = new DataFilterExtension({ filterSize: 1 });
const filter2 = new DataFilterExtension({ filterSize: 2 });
const pathOffset = new PathStyleExtension({ offset: true });

/** Background roads fade out with the route draw, then disappear so the analysis box does not stay. */
export function roadsOpacity(finished: boolean, reveal: number): number {
  if (!finished) return 1;
  return 1 - Math.min(1, Math.max(0, reveal));
}
/** Higher wins when labels overlap. */
const MEETING_LABEL_PRIORITY = 2;
const ROUTE_LABEL_PRIORITY = 1;

/** Label looks; labelPlacement estimates their screen boxes from the same numbers. */
const ROUTE_LABEL = { size: 15, padding: [7, 4] as [number, number], offsetY: 20, baseline: "top" as const };
const MEETING_LABEL = { size: 17, padding: [8, 4] as [number, number], offsetY: -24, baseline: "center" as const };

const FONT = '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';

/**
 * Additive blending, so overlapping glows brighten instead of covering each other.
 * The source is weighted by its alpha (never ONE), so colour alpha and layer opacity still apply.
 */
const ADDITIVE = {
  blend: true,
  blendColorOperation: "add",
  blendColorSrcFactor: "src-alpha",
  blendColorDstFactor: "one",
  blendAlphaOperation: "add",
  blendAlphaSrcFactor: "src-alpha",
  blendAlphaDstFactor: "one",
  depthCompare: "always",
} as const;

/** Dark translucent chip behind labels on the dark map. */
const CHIP: [number, number, number, number] = [8, 10, 18, 235];

export interface SceneInput {
  run: PreparedRun;
  result: SolveOk;
  stepOf: (friendId: string) => number;
  finished: boolean;
  /** Route draw-on progress once finished, 0..1. */
  reveal: number;
  /** After results, exploration trees fade to settled opacity; 0..1. */
  exploreFade?: number;
  /** Title on the meeting pin; defaults to meetingTitle(result). */
  endLabel?: string;
  /** Lon/lat to screen px. When given, labels that would cover a higher-priority label are left out. */
  project?: (p: LonLat) => [number, number];
}

/** Settled-tree opacity while the search plays. */
export const TREE_OPACITY_PLAYING = 0.45;
/** Exploration trees after results: faint enough to read routes and the basemap. */
export const TREE_OPACITY_SETTLED = 0.15;

/**
 * Tree opacity while playing, or after results once ``exploreFade`` reaches 1 (0..1 over ~400ms).
 * Finished runs keep trees at ``TREE_OPACITY_SETTLED``, not full strength.
 */
export function treeOpacity(finished: boolean, exploreFade: number): number {
  if (!finished) return TREE_OPACITY_PLAYING;
  const t = Math.min(1, Math.max(0, exploreFade));
  return TREE_OPACITY_PLAYING + (TREE_OPACITY_SETTLED - TREE_OPACITY_PLAYING) * t;
}

/** Called every frame while playing or revealing; pure. */
export function buildLayers({
  run,
  result,
  stepOf,
  finished,
  reveal,
  exploreFade = finished ? 1 : 0,
  endLabel,
  project,
}: SceneInput): Layer[] {
  const layers: Layer[] = [
    new PathLayer({
      id: "roads",
      data: run.roads,
      _pathType: "open",
      getWidth: 1,
      widthUnits: "pixels",
      widthMinPixels: 1,
      opacity: roadsOpacity(finished, reveal),
      visible: roadsOpacity(finished, reveal) > 0,
    }),
  ];

  // All trees under all frontiers, so no friend's search buries another's frontier.
  // Additive blend plus a sideways offset: a later friend brightens the overlap instead of painting over it.
  const treeOffsets = friendOffsets(run.friends.length);
  run.friends.forEach((f, index) => {
    layers.push(
      new PathLayer({
        id: `tree-${f.friendId}`,
        data: f.tree,
        _pathType: "open",
        getWidth: 1.5,
        widthUnits: "pixels",
        parameters: ADDITIVE,
        extensions: [filter1, pathOffset],
        getOffset: treeOffsets[index] ?? 0,
        filterRange: treeFilterRange(stepOf(f.friendId)),
        opacity: treeOpacity(finished, exploreFade),
        visible: treeOpacity(finished, exploreFade) > 0,
      }),
    );
  });
  for (const f of run.friends) {
    layers.push(
      new ScatterplotLayer({
        id: `frontier-${f.friendId}`,
        data: f.frontier,
        getRadius: 2.5,
        radiusUnits: "pixels",
        parameters: ADDITIVE,
        extensions: [filter2],
        filterRange: frontierFilterRange(stepOf(f.friendId)),
        // Hidden once finished so nothing glows over the result; the id stays so layer order is stable.
        visible: !finished,
        opacity: finished ? 0 : 1,
      }),
    );
  }

  if (!finished) return layers;

  const revealed = reveal >= 1;
  const pinTitle = endLabel ?? meetingTitle(result);
  const routes = revealed ? routeLabels(result, 1) : [];
  const shown = project ? visibleLabels(project, result, pinTitle, revealed, routes) : undefined;
  layers.push(...routeLayers(result, reveal));
  if (revealed) {
    layers.push(
      ...meetingPinLayers(result),
      routeLabelLayer(shown ? routes.filter((d) => shown.has(`route-${d.friendId}`)) : routes),
      meetingLabelLayer(result, shown && !shown.has("meeting") ? "" : pinTitle),
    );
  }
  return layers;
}

/** Keys ("meeting", "route-<friendId>") of the labels that fit without covering a higher-priority one. */
function visibleLabels(
  project: (p: LonLat) => [number, number],
  result: SolveOk,
  pinTitle: string,
  revealed: boolean,
  routes: RouteLabel[],
): Set<string> {
  const candidate = (key: string, priority: number, at: LonLat, spec: LabelSpec): LabelCandidate => ({
    key,
    priority,
    ...labelBox(project(at), spec),
  });
  const all: LabelCandidate[] = [];
  if (revealed) {
    all.push(
      candidate("meeting", MEETING_LABEL_PRIORITY, [result.meeting.lon, result.meeting.lat], {
        text: pinTitle,
        ...MEETING_LABEL,
      }),
    );
    for (const r of routes) {
      all.push(candidate(`route-${r.friendId}`, ROUTE_LABEL_PRIORITY, r.position, { text: r.text, ...ROUTE_LABEL }));
    }
  }
  return placeLabels(all);
}

interface DrawnRoute {
  friendId: string;
  color: RGB;
  path: LonLat[];
  offset: number;
}

function routeLayers(result: SolveOk, reveal: number): Layer[] {
  const offsets = friendOffsets(result.friends.length);
  const drawn: DrawnRoute[] = result.friends.map((f: FriendResult, index) => ({
    friendId: f.friend_id,
    color: lighten(f.color, 0),
    path: trimPath(f.path, reveal),
    offset: offsets[index] ?? 0,
  }));
  // One opaque line in ordinary compositing. A wider additive underlay reads as a coloured bloom
  // and, with destination factor "one", lightens the basemap.
  return [
    new PathLayer<DrawnRoute>({
      id: "route-core",
      data: drawn,
      getPath: (d) => d.path,
      getColor: (d) => [...d.color, 255],
      getWidth: 4,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      updateTriggers: { getPath: reveal },
      extensions: [pathOffset],
      // PathStyleExtension reads getOffset; PathLayer's props type does not list it.
      ...({ getOffset: (d: DrawnRoute) => d.offset } as object),
    }),
  ];
}

function meetingPinLayers(result: SolveOk): Layer[] {
  const m = result.meeting;
  const at = (d: typeof m): LonLat => [d.lon, d.lat];
  return [
    new ScatterplotLayer({
      id: "meeting-glow",
      data: [m],
      getPosition: at,
      getFillColor: [255, 255, 255, 48],
      getRadius: 18,
      radiusUnits: "pixels",
    }),
    new ScatterplotLayer({
      id: "meeting",
      data: [m],
      getPosition: at,
      getFillColor: [255, 255, 255, 255],
      getLineColor: [255, 255, 255, 140],
      stroked: true,
      getRadius: 7,
      radiusUnits: "pixels",
      lineWidthUnits: "pixels",
      getLineWidth: 3,
    }),
  ];
}

function routeLabelLayer(labels: RouteLabel[]): Layer {
  return new TextLayer<RouteLabel>({
    id: "route-labels",
    data: labels,
    getPosition: (d) => d.position,
    getText: (d) => d.text,
    getColor: (d) => [...lighten(d.color, 0), 255],
    characterSet: "auto",
    fontFamily: FONT,
    fontWeight: "bold",
    getSize: ROUTE_LABEL.size,
    getAlignmentBaseline: ROUTE_LABEL.baseline,
    getPixelOffset: [0, ROUTE_LABEL.offsetY],
    background: true,
    getBackgroundColor: CHIP,
    backgroundPadding: ROUTE_LABEL.padding,
  });
}

/** An empty title draws no label (the layer id stays, so layer order is stable). */
function meetingLabelLayer(result: SolveOk, title: string): Layer {
  const m = result.meeting;
  return new TextLayer<typeof m>({
    id: "meeting-label",
    data: title === "" ? [] : [m],
    getPosition: (d: typeof m) => [d.lon, d.lat],
    getText: () => title,
    characterSet: "auto",
    fontFamily: FONT,
    fontWeight: "bold",
    getSize: MEETING_LABEL.size,
    getPixelOffset: [0, MEETING_LABEL.offsetY],
    getColor: [255, 255, 255, 255],
    background: true,
    getBackgroundColor: CHIP,
    backgroundPadding: MEETING_LABEL.padding,
  });
}
