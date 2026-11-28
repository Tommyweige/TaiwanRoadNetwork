import type { Layer } from "@deck.gl/core";
import { CollisionFilterExtension, DataFilterExtension, type CollisionFilterExtensionProps } from "@deck.gl/extensions";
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
import { meetingTitle, routeLabels, trimPath, type LonLat, type RouteLabel } from "./routeGeometry";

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
const labelCollision = new CollisionFilterExtension();
/** Higher wins when labels overlap. CollisionFilterExtension accepts -1000..1000. */
const MEETING_LABEL_PRIORITY = 1000;
const ROUTE_LABEL_PRIORITY = 100;
const PLACE_LABEL_PRIORITY = 0;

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
export function buildLayers({ run, result, stepOf, finished, reveal, endLabel }: SceneInput): Layer[] {
  const layers: Layer[] = [
    new PathLayer({
      id: "roads",
      data: run.roads,
      _pathType: "open",
      getColor: [90, 110, 140, 40],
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
        getColor: [...f.color, 255],
        getWidth: 1.5,
        widthUnits: "pixels",
        extensions: [filter1],
        filterRange: treeFilterRange(stepOf(f.friendId)),
        opacity: treeOpacity(finished, reveal),
        visible: treeOpacity(finished, reveal) > 0,
      }),
    );
  }
  for (const f of run.friends) {
    layers.push(
      new ScatterplotLayer({
        id: `frontier-${f.friendId}`,
        data: f.frontier,
        getFillColor: [...f.light, 220],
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
  layers.push(...routeLayers(result, reveal), ...placeLayers(result.nearby_places, placeLabelHidden));
  if (revealed) {
    layers.push(...meetingPinLayers(result), routeLabelLayer(result), meetingLabelLayer(result, pinTitle));
  }
  return layers;
}

interface DrawnRoute {
  friendId: string;
  color: RGB;
  path: LonLat[];
}

function routeLayers(result: SolveOk, reveal: number): Layer[] {
  const drawn: DrawnRoute[] = result.friends.map((f: FriendResult) => ({
    friendId: f.friend_id,
    color: lighten(f.color, 0),
    path: trimPath(f.path, reveal),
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
    }),
  ];
}

function placeLayers(places: NearbyPlace[], hiddenLabel?: string): Layer[] {
  const labelOf = (d: NearbyPlace) => d.name || d.category;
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
    new TextLayer<NearbyPlace, CollisionFilterExtensionProps>({
      id: "place-labels",
      data: hiddenLabel === undefined ? places : places.filter((d) => labelOf(d) !== hiddenLabel),
      getPosition: (d) => [d.lon, d.lat],
      getText: labelOf,
      characterSet: "auto",
      fontFamily: FONT,
      getSize: 11,
      getPixelOffset: [0, -14],
      getColor: [215, 222, 235, 255],
      background: true,
      getBackgroundColor: CHIP,
      backgroundPadding: [3, 1],
      extensions: [labelCollision],
      collisionGroup: "labels",
      getCollisionPriority: PLACE_LABEL_PRIORITY,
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

function routeLabelLayer(result: SolveOk): Layer {
  return new TextLayer<RouteLabel, CollisionFilterExtensionProps>({
    id: "route-labels",
    data: routeLabels(result, 1),
    getPosition: (d) => d.position,
    getText: (d) => d.text,
    getColor: (d) => [...lighten(d.color, 0), 255],
    characterSet: "auto",
    fontFamily: FONT,
    fontWeight: "bold",
    getSize: 15,
    getAlignmentBaseline: "top",
    getPixelOffset: [0, 20],
    background: true,
    getBackgroundColor: CHIP,
    backgroundPadding: [7, 4],
    extensions: [labelCollision],
    collisionGroup: "labels",
    getCollisionPriority: ROUTE_LABEL_PRIORITY,
  });
}

function meetingLabelLayer(result: SolveOk, title: string): Layer {
  const m = result.meeting;
  return new TextLayer<typeof m, CollisionFilterExtensionProps>({
    id: "meeting-label",
    data: [m],
    getPosition: (d: typeof m) => [d.lon, d.lat],
    getText: () => title,
    characterSet: "auto",
    fontFamily: FONT,
    fontWeight: "bold",
    getSize: 17,
    getPixelOffset: [0, -24],
    getColor: [255, 255, 255, 255],
    background: true,
    getBackgroundColor: CHIP,
    backgroundPadding: [8, 4],
    extensions: [labelCollision],
    collisionGroup: "labels",
    getCollisionPriority: MEETING_LABEL_PRIORITY,
  });
}
