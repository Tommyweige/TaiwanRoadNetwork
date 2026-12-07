import { COORDINATE_SYSTEM, type Layer } from "@deck.gl/core";
import { DataFilterExtension, PathStyleExtension } from "@deck.gl/extensions";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { mapThemeTokens, schemeRouteColor, type ColorScheme, type RGB } from "../theme";
import type { FriendResult, SolveOk } from "../types/api";
import { frontierFilterRange, treeFilterRange } from "./binary";
import { labelBox, placeLabels, type LabelCandidate, type LabelSpec } from "./labelPlacement";
import { meetingTitle, routeLabels, trimPath, type LonLat, type RouteLabel } from "./routeGeometry";
import { friendOffsets } from "./searchStyle";

import type { PreparedRun } from "./prepare";
import type { SlicedRun } from "./timeSlice";

/** Layer props for data whose positions are offsets from an origin (phone runs). */
function placed(data: { coordinateOrigin?: [number, number, number] }) {
  return data.coordinateOrigin
    ? { coordinateSystem: COORDINATE_SYSTEM.LNGLAT_OFFSETS, coordinateOrigin: data.coordinateOrigin }
    : {};
}

export { prepareRun, recolorPreparedRun, type PreparedFriend, type PreparedRun } from "./prepare";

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
/** Markers are never covered: friend pins and the meeting pin outrank every label. */
const MARKER_PRIORITY = 3;
const MEETING_LABEL_PRIORITY = 2;
const ROUTE_LABEL_PRIORITY = 1;
/** Screen size of a friend marker (34px + ring) and of the meeting pin, for label placement. */
const FRIEND_MARKER_BOX_PX = 36;
const MEETING_PIN_RADIUS_PX = 14;

/** Label looks; labelPlacement estimates their screen boxes from the same numbers. */
const ROUTE_LABEL = { size: 15, padding: [7, 4] as [number, number], offsetY: 20, baseline: "top" as const };
const MEETING_LABEL = { size: 17, padding: [8, 4] as [number, number], offsetY: -32, baseline: "center" as const };

const FONT = '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';

/**
 * Additive blending on dark maps, so overlapping glows brighten instead of covering each other.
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

/** Standard alpha blending on light maps (additive blending clamps to white on light backgrounds). */
const ALPHA_BLEND = {
  blend: true,
  blendColorOperation: "add",
  blendColorSrcFactor: "src-alpha",
  blendColorDstFactor: "one-minus-src-alpha",
  blendAlphaOperation: "add",
  blendAlphaSrcFactor: "one",
  blendAlphaDstFactor: "one-minus-src-alpha",
  depthCompare: "always",
} as const;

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
  /** Current appearance scheme; defaults to dark. */
  scheme?: ColorScheme;
  /** Keep the solved routes, pin, and labels visible while animating (e.g. manual replay). */
  showResult?: boolean;
  /** Time-sliced chunks + how many chunks are active this frame (used on software WebGL). */
  sliced?: { run: SlicedRun; activeChunks: number };
}

/** Settled-tree opacity while the search plays. */
export const TREE_OPACITY_PLAYING = 0.45;
/** Exploration trees after results: faint enough to read routes and the basemap. */
export const TREE_OPACITY_SETTLED = 0.15;

/**
 * Tree opacity while playing, or after results once ``exploreFade`` reaches 1 (0..1 over ~400ms).
 * Finished runs keep trees at ``TREE_OPACITY_SETTLED``, not full strength.
 */
export function treeOpacity(finished: boolean, exploreFade: number, scheme: ColorScheme = "dark"): number {
  const playing = scheme === "light" ? 0.55 : TREE_OPACITY_PLAYING;
  const settled = scheme === "light" ? 0.18 : TREE_OPACITY_SETTLED;
  if (!finished) return playing;
  const t = Math.min(1, Math.max(0, exploreFade));
  return playing + (settled - playing) * t;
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
  scheme = "dark",
  showResult = finished,
  sliced,
}: SceneInput): Layer[] {
  const searchBlend = scheme === "light" ? ALPHA_BLEND : ADDITIVE;
  const roadsVis = sliced ? false : roadsOpacity(finished, reveal) > 0;
  const layers: Layer[] = [
    new PathLayer({
      id: "roads",
      // A result-only run (no animation) has no roads; the id stays so layer order is stable.
      data: !sliced && run.roads.length > 0 ? run.roads : [],
      ...placed(run.roads),
      _pathType: "open",
      getWidth: 1,
      widthUnits: "pixels",
      widthMinPixels: 1,
      opacity: sliced ? 0 : roadsOpacity(finished, reveal),
      visible: roadsVis,
    }),
  ];

  // All trees under all frontiers, so no friend's search buries another's frontier.
  const treeOffsets = friendOffsets(run.friends.length);
  const currentTreeOpacity = treeOpacity(finished, exploreFade, scheme);
  if (sliced) {
    const limit = sliced.activeChunks;
    sliced.run.friends.forEach((sf, index) => {
      const step = stepOf(sf.friendId);
      const count = Math.min(limit, sf.treeChunks.length);
      for (let c = 0; c < count; c++) {
        const chunk = sf.treeChunks[c]!;
        layers.push(
          new PathLayer({
            id: `tree-${sf.friendId}-c${c}`,
            data: chunk,
            ...placed(chunk),
            _pathType: "open",
            getWidth: 1.5,
            widthUnits: "pixels",
            parameters: searchBlend,
            extensions: [filter1, pathOffset],
            getOffset: treeOffsets[index] ?? 0,
            filterRange: treeFilterRange(step),
            opacity: currentTreeOpacity,
            visible: currentTreeOpacity > 0,
          }),
        );
      }
    });
    for (const sf of sliced.run.friends) {
      const step = stepOf(sf.friendId);
      const count = Math.min(limit, sf.frontierChunks.length);
      for (let c = 0; c < count; c++) {
        const chunk = sf.frontierChunks[c]!;
        layers.push(
          new ScatterplotLayer({
            id: `frontier-${sf.friendId}-c${c}`,
            data: chunk,
            ...placed(chunk),
            getRadius: scheme === "light" ? 3 : 2.5,
            radiusUnits: "pixels",
            parameters: searchBlend,
            extensions: [filter2],
            filterRange: frontierFilterRange(step),
            visible: !finished,
            opacity: finished ? 0 : 1,
          }),
        );
      }
    }
  } else {
    run.friends.forEach((f, index) => {
      layers.push(
        new PathLayer({
          id: `tree-${f.friendId}`,
          data: f.tree,
          ...placed(f.tree),
          _pathType: "open",
          getWidth: 1.5,
          widthUnits: "pixels",
          parameters: searchBlend,
          extensions: [filter1, pathOffset],
          getOffset: treeOffsets[index] ?? 0,
          filterRange: treeFilterRange(stepOf(f.friendId)),
          opacity: currentTreeOpacity,
          visible: currentTreeOpacity > 0,
        }),
      );
    });
    for (const f of run.friends) {
      layers.push(
        new ScatterplotLayer({
          id: `frontier-${f.friendId}`,
          data: f.frontier,
          ...placed(f.frontier),
          getRadius: scheme === "light" ? 3 : 2.5,
          radiusUnits: "pixels",
          parameters: searchBlend,
          extensions: [filter2],
          filterRange: frontierFilterRange(stepOf(f.friendId)),
          // Hidden once finished so nothing glows over the result; the id stays so layer order is stable.
          visible: !finished,
          opacity: finished ? 0 : 1,
        }),
      );
    }
  }

  if (!showResult) return layers;

  const effectiveReveal = finished ? reveal : 1;
  const revealed = effectiveReveal >= 1;
  const pinTitle = endLabel ?? meetingTitle(result);
  const routes = revealed ? routeLabels(result, 1) : [];
  const shown = project ? visibleLabels(project, result, pinTitle, revealed, routes) : undefined;
  layers.push(...routeLayers(result, effectiveReveal, scheme));
  if (revealed) {
    layers.push(
      ...meetingPinLayers(result, scheme),
      routeLabelLayer(shown ? routes.filter((d) => shown.has(`route-${d.friendId}`)) : routes, scheme),
      meetingLabelLayer(result, shown && !shown.has("meeting") ? "" : pinTitle, scheme),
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
  const marker = (key: string, at: LonLat, size: number) => {
    const [x, y] = project(at);
    all.push({ key, priority: MARKER_PRIORITY, x0: x - size / 2, y0: y - size / 2, x1: x + size / 2, y1: y + size / 2 });
  };
  marker("pin-meeting", [result.meeting.lon, result.meeting.lat], MEETING_PIN_RADIUS_PX * 2 + 4);
  for (const f of result.friends) marker(`pin-${f.friend_id}`, [f.snapped_lon, f.snapped_lat], FRIEND_MARKER_BOX_PX);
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

function routeLayers(result: SolveOk, reveal: number, scheme: ColorScheme): Layer[] {
  const tokens = mapThemeTokens(scheme);
  const offsets = friendOffsets(result.friends.length);
  const drawn: DrawnRoute[] = result.friends.map((f: FriendResult, index) => ({
    friendId: f.friend_id,
    color: schemeRouteColor(f.color, scheme),
    path: trimPath(f.path, reveal),
    offset: offsets[index] ?? 0,
  }));
  // Contrasting casing under a solid 4 px core so routes stay legible on both light and dark basemaps.
  return [
    new PathLayer<DrawnRoute>({
      id: "route-casing",
      data: drawn,
      getPath: (d) => d.path,
      getColor: tokens.routeCasing,
      getWidth: 7,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      updateTriggers: { getPath: reveal, getColor: scheme },
      extensions: [pathOffset],
      ...({ getOffset: (d: DrawnRoute) => d.offset } as object),
    }),
    new PathLayer<DrawnRoute>({
      id: "route-core",
      data: drawn,
      getPath: (d) => d.path,
      getColor: (d) => [...d.color, 255],
      getWidth: 4,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      updateTriggers: { getPath: reveal, getColor: scheme },
      extensions: [pathOffset],
      // PathStyleExtension reads getOffset; PathLayer's props type does not list it.
      ...({ getOffset: (d: DrawnRoute) => d.offset } as object),
    }),
  ];
}

function meetingPinLayers(result: SolveOk, scheme: ColorScheme): Layer[] {
  const tokens = mapThemeTokens(scheme);
  const m = result.meeting;
  const at = (d: typeof m): LonLat => [d.lon, d.lat];
  return [
    new ScatterplotLayer({
      id: "meeting-glow",
      data: [m],
      getPosition: at,
      getFillColor: tokens.meetingGlow,
      getRadius: MEETING_PIN_RADIUS_PX + 6,
      radiusUnits: "pixels",
      updateTriggers: { getFillColor: scheme },
    }),
    new ScatterplotLayer({
      id: "meeting",
      data: [m],
      getPosition: at,
      getFillColor: tokens.meetingFill,
      getLineColor: tokens.meetingStroke,
      stroked: true,
      getRadius: MEETING_PIN_RADIUS_PX,
      radiusUnits: "pixels",
      lineWidthUnits: "pixels",
      getLineWidth: 2,
      updateTriggers: { getFillColor: scheme, getLineColor: scheme },
    }),
    // ★ on the pin: it reads as the meeting point, above the basemap's own place names.
    new TextLayer({
      id: "meeting-star",
      data: [m],
      getPosition: at,
      getText: () => "★",
      characterSet: ["★"],
      fontFamily: FONT,
      getSize: 16,
      getColor: tokens.meetingGlyph,
      updateTriggers: { getColor: scheme },
    }),
  ];
}

function routeLabelLayer(labels: RouteLabel[], scheme: ColorScheme): Layer {
  const tokens = mapThemeTokens(scheme);
  return new TextLayer<RouteLabel>({
    id: "route-labels",
    data: labels,
    getPosition: (d) => d.position,
    getText: (d) => d.text,
    getColor: (d) => [...schemeRouteColor(d.color, scheme), 255],
    characterSet: "auto",
    fontFamily: FONT,
    fontWeight: "bold",
    getSize: ROUTE_LABEL.size,
    getAlignmentBaseline: ROUTE_LABEL.baseline,
    getPixelOffset: [0, ROUTE_LABEL.offsetY],
    background: true,
    getBackgroundColor: tokens.chipBg,
    backgroundPadding: ROUTE_LABEL.padding,
    updateTriggers: { getColor: scheme, getBackgroundColor: scheme },
  });
}

/** An empty title draws no label (the layer id stays, so layer order is stable). */
function meetingLabelLayer(result: SolveOk, title: string, scheme: ColorScheme): Layer {
  const tokens = mapThemeTokens(scheme);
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
    getColor: tokens.meetingLabelText,
    background: true,
    getBackgroundColor: tokens.chipBg,
    backgroundPadding: MEETING_LABEL.padding,
    updateTriggers: { getColor: scheme, getBackgroundColor: scheme },
  });
}
