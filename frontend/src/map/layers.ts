import type { Layer } from "@deck.gl/core";
import { DataFilterExtension, PathStyleExtension } from "@deck.gl/extensions";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { lighten } from "../components/format";
import type { FriendResult, NearbyPlace, SolveOk } from "../types/api";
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
import { featherPoints, featherSegments, friendOffsets, type BBox } from "./searchStyle";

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

export function prepareRun(roads: Roads, playback: FriendPlayback[], bbox?: BBox): PreparedRun {
  const r = buildRoadPaths(roads);
  const roadsFaded = featherSegments(r.positions, r.startIndices, bbox, [90, 110, 140], 40);
  return {
    roads: {
      length: roadsFaded.length,
      startIndices: roadsFaded.startIndices,
      attributes: {
        getPath: { value: roadsFaded.positions, size: 2 },
        getColor: { value: roadsFaded.colors, size: 4 },
      },
    },
    friends: playback.map((f) => {
      const color = lighten(f.color, 0);
      const light = lighten(f.color, 0.45);
      const tree = buildTreePaths(roads, f);
      const frontier = buildFrontierPoints(roads, f);
      const treeFaded = featherSegments(tree.positions, tree.startIndices, bbox, color, 255, tree.filterValues);
      const frontierColors = featherPoints(frontier.positions, light, 220, bbox);
      return {
        friendId: f.friendId,
        color,
        light,
        tree: {
          length: treeFaded.length,
          startIndices: treeFaded.startIndices,
          attributes: {
            getPath: { value: treeFaded.positions, size: 2 },
            getFilterValue: { value: treeFaded.filterValues ?? tree.filterValues, size: 1 },
            getColor: { value: treeFaded.colors, size: 4 },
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
    }),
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
const PLACE_LABEL_PRIORITY = 0;

/** Label looks; labelPlacement estimates their screen boxes from the same numbers. */
const PLACE_LABEL = { size: 11, padding: [3, 1] as [number, number], offsetY: -14, baseline: "center" as const };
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
const CHIP: [number, number, number, number] = [12, 14, 24, 215];

export interface SceneInput {
  run: PreparedRun;
  result: SolveOk;
  stepOf: (friendId: string) => number;
  finished: boolean;
  /** Route draw-on progress once finished, 0..1. */
  reveal: number;
  /** Title on the meeting pin; defaults to meetingTitle(result). */
  endLabel?: string;
  /** Lon/lat to screen px. When given, labels that would cover a higher-priority label are left out. */
  project?: (p: LonLat) => [number, number];
}

/** Settled-tree opacity while the search plays. */
export const TREE_OPACITY_PLAYING = 0.45;
/** Settled-tree opacity once the routes are fully revealed: none. Several friends' trees stack on the same streets and, at country zoom, hundreds of thousands of segments share each pixel, so any faint opacity still saturates into a solid sheet. */
export const TREE_OPACITY_REVEALED = 0;

/** Tree opacity fades linearly with the route reveal once the run has finished. */
export function treeOpacity(finished: boolean, reveal: number): number {
  if (!finished) return TREE_OPACITY_PLAYING;
  const t = Math.min(1, Math.max(0, reveal));
  return TREE_OPACITY_PLAYING + (TREE_OPACITY_REVEALED - TREE_OPACITY_PLAYING) * t;
}

/** Called every frame while playing or revealing; pure. */
export function buildLayers({ run, result, stepOf, finished, reveal, endLabel, project }: SceneInput): Layer[] {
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
        opacity: treeOpacity(finished, reveal),
        visible: treeOpacity(finished, reveal) > 0,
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
  // Once the pin shows a place's name, that place's own small label would just repeat it.
  const placeLabelHidden = revealed ? pinTitle : undefined;
  const places = result.nearby_places.filter((d) => placeLabelOf(d) !== placeLabelHidden);
  const routes = revealed ? routeLabels(result, 1) : [];
  const shown = project ? visibleLabels(project, result, pinTitle, revealed, routes, places) : undefined;
  layers.push(
    ...routeLayers(result, reveal),
    ...placeLayers(result.nearby_places, shown ? places.filter((_, i) => shown.has(`place-${i}`)) : places),
  );
  if (revealed) {
    layers.push(
      ...meetingPinLayers(result),
      routeLabelLayer(shown ? routes.filter((d) => shown.has(`route-${d.friendId}`)) : routes),
      meetingLabelLayer(result, shown && !shown.has("meeting") ? "" : pinTitle),
    );
  }
  return layers;
}

const placeLabelOf = (d: NearbyPlace) => d.name || d.category;

/** Keys ("meeting", "route-<friendId>", "place-<index>") of the labels that fit without covering a higher-priority one. */
function visibleLabels(
  project: (p: LonLat) => [number, number],
  result: SolveOk,
  pinTitle: string,
  revealed: boolean,
  routes: RouteLabel[],
  places: NearbyPlace[],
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
  places.forEach((p, i) =>
    all.push(candidate(`place-${i}`, PLACE_LABEL_PRIORITY, [p.lon, p.lat], { text: placeLabelOf(p), ...PLACE_LABEL })),
  );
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
  const common = {
    data: drawn,
    getPath: (d: DrawnRoute) => d.path,
    widthUnits: "pixels" as const,
    capRounded: true,
    jointRounded: true,
    updateTriggers: { getPath: reveal },
  };
  return [
    new PathLayer<DrawnRoute>({
      ...common,
      id: "route-glow",
      getColor: (d) => [...d.color, 90],
      getWidth: 14,
      parameters: ADDITIVE,
    }),
    new PathLayer<DrawnRoute>({
      ...common,
      id: "route-core",
      getColor: (d) => [...d.color, 255],
      getWidth: 4,
      extensions: [pathOffset],
      // PathStyleExtension reads getOffset; PathLayer's props type does not list it.
      ...({ getOffset: (d: DrawnRoute) => d.offset } as object),
    }),
  ];
}

function placeLayers(places: NearbyPlace[], labelled: NearbyPlace[]): Layer[] {
  return [
    // Id "places" and pickable: MapView's tooltip and popup depend on both.
    new ScatterplotLayer<NearbyPlace>({
      id: "places",
      data: places,
      getPosition: (d) => [d.lon, d.lat],
      getFillColor: [24, 28, 40, 255],
      getLineColor: [220, 228, 240, 255],
      stroked: true,
      lineWidthUnits: "pixels",
      getLineWidth: 1.5,
      getRadius: 6,
      radiusUnits: "pixels",
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 255, 255, 120],
    }),
    new TextLayer<NearbyPlace>({
      id: "place-labels",
      data: labelled,
      getPosition: (d) => [d.lon, d.lat],
      getText: placeLabelOf,
      characterSet: "auto",
      fontFamily: FONT,
      getSize: PLACE_LABEL.size,
      getPixelOffset: [0, PLACE_LABEL.offsetY],
      getColor: [215, 222, 235, 255],
      background: true,
      getBackgroundColor: CHIP,
      backgroundPadding: PLACE_LABEL.padding,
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
      getFillColor: [255, 255, 255, 60],
      getRadius: 18,
      radiusUnits: "pixels",
      parameters: ADDITIVE,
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
