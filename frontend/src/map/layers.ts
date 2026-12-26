import { COORDINATE_SYSTEM, type Layer } from "@deck.gl/core";
import { DataFilterExtension, PathStyleExtension } from "@deck.gl/extensions";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { mapThemeTokens, schemeRouteColor, type ColorScheme, type RGB, type RGBA } from "../theme";
import type { FriendResult, SolveOk } from "../types/api";
import { frontierFilterRange, treeFilterRange } from "./binary";
import { labelBox, placeLabels, type LabelCandidate, type LabelSpec } from "./labelPlacement";
import { meetingTitle, routeLabels, trimPath, type LonLat, type RouteLabel } from "./routeGeometry";
import { routeCoreOffsets } from "./searchStyle";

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
const MEETING_PIN_RADIUS_PX = 16;

/** Label looks; labelPlacement estimates their screen boxes from the same numbers. */
const ROUTE_LABEL = { size: 13.5, padding: [9, 4] as [number, number], offsetY: 22, baseline: "top" as const };
const MEETING_LABEL = { size: 16, padding: [9, 5] as [number, number], offsetY: -34, baseline: "center" as const };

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
  /** Current user's friend id (room mode); always highlighted in spotlight mode (> 10 friends). */
  ownFriendId?: string | null;
  /** Friend hovered/selected in the inspector; highlighted on the map in spotlight mode. */
  highlightedFriendId?: string | null;
  /** Time-sliced chunks + how many chunks are active this frame (used on software WebGL). */
  sliced?: { run: SlicedRun; activeChunks: number };
  /** Phone optimization: fade exploration trees fully out once the result settles, avoiding heavy additive overdraw on pan/zoom. */
  hideSettledTrees?: boolean;
  /** Phone optimization: skip background analysis roads (basemap already draws roads) to avoid an extra shader compile and overdraw. */
  hideRoads?: boolean;
}

/** Above this many friends, non-spotlight routes fade to quiet neutral lines so the map stays readable. */
export const SPOTLIGHT_THRESHOLD = 10;

/**
 * Friend ids to keep vividly highlighted in spotlight mode (> 10 friends):
 * the farthest 2 bottleneck friends, `ownFriendId` (if present), and `highlightedFriendId` (if present).
 * Returns `null` when `result.friends.length <= SPOTLIGHT_THRESHOLD` (all friends highlighted).
 */
export function spotlightFriendIds(
  result: SolveOk,
  ownFriendId?: string | null,
  highlightedFriendId?: string | null,
): Set<string> | null {
  if (result.friends.length <= SPOTLIGHT_THRESHOLD) return null;
  const ids = new Set<string>();
  const byDist = [...result.friends].sort((a, b) => b.distance_m - a.distance_m);
  for (const f of byDist.slice(0, 2)) ids.add(f.friend_id);
  if (ownFriendId && result.friends.some((f) => f.friend_id === ownFriendId)) ids.add(ownFriendId);
  if (highlightedFriendId && result.friends.some((f) => f.friend_id === highlightedFriendId)) {
    ids.add(highlightedFriendId);
  }
  return ids;
}

/** Settled-tree opacity while the search plays. */
export const TREE_OPACITY_PLAYING = 0.45;
/** Exploration trees after results: faint enough to read routes and the basemap. */
export const TREE_OPACITY_SETTLED = 0.15;

/**
 * Tree opacity while playing, or after results once ``exploreFade`` reaches 1 (0..1 over ~400ms).
 * Finished runs keep trees at ``TREE_OPACITY_SETTLED``, unless ``hideSettledTrees`` fades them to 0.
 */
export function treeOpacity(
  finished: boolean,
  exploreFade: number,
  scheme: ColorScheme = "dark",
  hideSettledTrees = false,
): number {
  const playing = scheme === "light" ? 0.55 : TREE_OPACITY_PLAYING;
  const settled = hideSettledTrees ? 0 : scheme === "light" ? 0.18 : TREE_OPACITY_SETTLED;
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
  ownFriendId = null,
  highlightedFriendId = null,
  sliced,
  hideSettledTrees = false,
  hideRoads = false,
}: SceneInput): Layer[] {
  const searchBlend = scheme === "light" ? ALPHA_BLEND : ADDITIVE;
  const skipRoads = Boolean(sliced || hideRoads);
  const roadsVis = skipRoads ? false : roadsOpacity(finished, reveal) > 0;
  const layers: Layer[] = [
    new PathLayer({
      id: "roads",
      // A result-only run (no animation) has no roads; the id stays so layer order is stable.
      data: !skipRoads && run.roads.length > 0 ? run.roads : [],
      ...placed(run.roads),
      _pathType: "open",
      getWidth: 1,
      widthUnits: "pixels",
      widthMinPixels: 1,
      opacity: skipRoads ? 0 : roadsOpacity(finished, reveal),
      visible: roadsVis,
    }),
  ];

  // All trees under all frontiers, so no friend's search buries another's frontier.
  const treeOffsets = routeCoreOffsets(run.friends.length);
  const currentTreeOpacity = treeOpacity(finished, exploreFade, scheme, hideSettledTrees);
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
  const spotlight = spotlightFriendIds(result, ownFriendId, highlightedFriendId);
  const pinTitle = endLabel ?? meetingTitle(result);
  const allRoutes = revealed ? cachedRouteLabels(result) : [];
  const routes = spotlight ? allRoutes.filter((r) => spotlight.has(r.friendId)) : allRoutes;
  const shown = project ? visibleLabels(project, result, pinTitle, revealed, routes) : undefined;
  const sharedOrigin = run.friends[0]?.tree.coordinateOrigin ?? run.roads.coordinateOrigin;
  layers.push(...routeLayers(result, effectiveReveal, scheme, sharedOrigin, spotlight, highlightedFriendId));
  if (revealed) {
    layers.push(
      ...meetingPinLayers(result, scheme, sharedOrigin),
      routeLabelLayer(shown ? routes.filter((d) => shown.has(`route-${d.friendId}`)) : routes, scheme),
      meetingLabelLayer(result, shown && !shown.has("meeting") ? "" : pinTitle, scheme),
    );
  }
  return layers;
}

const fullRoutesCache = new WeakMap<SolveOk, { light?: DrawnRoute[]; dark?: DrawnRoute[] }>();
const routeLabelsCache = new WeakMap<SolveOk, RouteLabel[]>();
const meetingDatumCache = new WeakMap<SolveOk["meeting"], [SolveOk["meeting"]]>();

function cachedMeetingDatum(m: SolveOk["meeting"]): [SolveOk["meeting"]] {
  let box = meetingDatumCache.get(m);
  if (!box) {
    box = [m];
    meetingDatumCache.set(m, box);
  }
  return box;
}

function cachedRouteLabels(result: SolveOk): RouteLabel[] {
  let labels = routeLabelsCache.get(result);
  if (!labels) {
    labels = routeLabels(result, 1);
    routeLabelsCache.set(result, labels);
  }
  return labels;
}

const ALWAYS_PASS_1: [number, number] = [0, 1];
const ALWAYS_PASS_2: [[number, number], [number, number]] = [
  [0, 1],
  [0.5, 2],
];
const CONSTANT_FILTER_1 = 0;
const CONSTANT_FILTER_2: [number, number] = [0, 1];

function offsetPath(path: LonLat[], origin: [number, number, number]): LonLat[] {
  const ox = origin[0];
  const oy = origin[1];
  return path.map((p): LonLat => [p[0] - ox, p[1] - oy]);
}

function drawnRoutesFor(
  result: SolveOk,
  reveal: number,
  scheme: ColorScheme,
  origin?: [number, number, number],
): DrawnRoute[] {
  if (reveal >= 1 && !origin) {
    let byScheme = fullRoutesCache.get(result);
    if (!byScheme) {
      byScheme = {};
      fullRoutesCache.set(result, byScheme);
    }
    const existing = byScheme[scheme];
    if (existing) return existing;
    const offsets = routeCoreOffsets(result.friends.length);
    const built: DrawnRoute[] = result.friends.map((f: FriendResult, index) => ({
      friendId: f.friend_id,
      color: schemeRouteColor(f.color, scheme),
      path: f.path,
      offset: offsets[index] ?? 0,
    }));
    byScheme[scheme] = built;
    return built;
  }
  if (reveal >= 1 && origin) {
    const key = `${scheme}:${origin[0]},${origin[1]}`;
    let byKey = offsetRoutesCache.get(result);
    if (!byKey) {
      byKey = new Map();
      offsetRoutesCache.set(result, byKey);
    }
    const existing = byKey.get(key);
    if (existing) return existing;
    const offsets = routeCoreOffsets(result.friends.length);
    const built: DrawnRoute[] = result.friends.map((f: FriendResult, index) => ({
      friendId: f.friend_id,
      color: schemeRouteColor(f.color, scheme),
      path: offsetPath(f.path, origin),
      offset: offsets[index] ?? 0,
    }));
    byKey.set(key, built);
    return built;
  }
  const offsets = routeCoreOffsets(result.friends.length);
  return result.friends.map((f: FriendResult, index) => {
    const trimmed = trimPath(f.path, reveal);
    return {
      friendId: f.friend_id,
      color: schemeRouteColor(f.color, scheme),
      path: origin ? offsetPath(trimmed, origin) : trimmed,
      offset: offsets[index] ?? 0,
    };
  });
}

const offsetRoutesCache = new WeakMap<SolveOk, Map<string, DrawnRoute[]>>();

/** Keys ("meeting", "route-<friendId>") of the labels that fit without covering a higher-priority one. */
export function visibleLabels(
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

function routeLayers(
  result: SolveOk,
  reveal: number,
  scheme: ColorScheme,
  origin?: [number, number, number],
  spotlight?: Set<string> | null,
  highlightedFriendId?: string | null,
): Layer[] {
  const tokens = mapThemeTokens(scheme);
  const drawn = drawnRoutesFor(result, reveal, scheme, origin);
  // On phone (lite) runs, share LNGLAT_OFFSETS + DataFilterExtension(1) with tree-* so deck.gl
  // reuses the already-compiled PathLayer shader instead of stalling ~300ms when routes reveal.
  const shared = origin
    ? {
        coordinateSystem: COORDINATE_SYSTEM.LNGLAT_OFFSETS,
        coordinateOrigin: origin,
        extensions: [filter1, pathOffset],
        filterRange: ALWAYS_PASS_1,
        getFilterValue: CONSTANT_FILTER_1,
      }
    : { extensions: [pathOffset] };
  // Contrasting 9 px casing under a solid 4.5 px core so routes stay legible on both light and dark basemaps.
  // PathStyleExtension scales `getOffset` by `getWidth`, so the casing scales its offset by 4.5/9 = 0.5
  // to stay concentric behind its own core line instead of drifting off as a detached shadow.
  const ROUTE_CASING_WIDTH = 9;
  const ROUTE_CORE_WIDTH = 4.5;
  const casingOffsetScale = ROUTE_CORE_WIDTH / ROUTE_CASING_WIDTH;
  if (spotlight) {
    const dimColor: RGBA = scheme === "dark" ? [148, 163, 184, 92] : [71, 85, 105, 76];
    const backgroundRoutes = drawn.filter((d) => !spotlight.has(d.friendId));
    const focusRoutes = drawn.filter((d) => spotlight.has(d.friendId));
    const focusKey = `${spotlight.size}:${[...spotlight].join(",")}:${highlightedFriendId ?? ""}`;
    return [
      new PathLayer<DrawnRoute>({
        id: "route-dim",
        data: backgroundRoutes,
        getPath: (d) => d.path,
        getColor: dimColor,
        getWidth: 2.2,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        updateTriggers: { getPath: `${reveal >= 1 ? result.run_id : reveal}:${focusKey}`, getColor: scheme },
        ...shared,
        ...({ getOffset: (d: DrawnRoute) => d.offset * (ROUTE_CORE_WIDTH / 2.2) } as object),
      }),
      new PathLayer<DrawnRoute>({
        id: "route-casing",
        data: focusRoutes,
        getPath: (d) => d.path,
        getColor: tokens.routeCasing,
        getWidth: ROUTE_CASING_WIDTH,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        updateTriggers: { getPath: `${reveal >= 1 ? result.run_id : reveal}:${focusKey}`, getColor: scheme },
        ...shared,
        ...({ getOffset: (d: DrawnRoute) => d.offset * casingOffsetScale } as object),
      }),
      new PathLayer<DrawnRoute>({
        id: "route-core",
        data: focusRoutes,
        getPath: (d) => d.path,
        getColor: (d) => [...d.color, 255],
        getWidth: ROUTE_CORE_WIDTH,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        updateTriggers: { getPath: `${reveal >= 1 ? result.run_id : reveal}:${focusKey}`, getColor: scheme },
        ...shared,
        ...({ getOffset: (d: DrawnRoute) => d.offset } as object),
      }),
    ];
  }
  return [
    new PathLayer<DrawnRoute>({
      id: "route-casing",
      data: drawn,
      getPath: (d) => d.path,
      getColor: tokens.routeCasing,
      getWidth: ROUTE_CASING_WIDTH,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      updateTriggers: { getPath: reveal >= 1 ? result : reveal, getColor: scheme },
      ...shared,
      ...({ getOffset: (d: DrawnRoute) => d.offset * casingOffsetScale } as object),
    }),
    new PathLayer<DrawnRoute>({
      id: "route-core",
      data: drawn,
      getPath: (d) => d.path,
      getColor: (d) => [...d.color, 255],
      getWidth: ROUTE_CORE_WIDTH,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      updateTriggers: { getPath: reveal >= 1 ? result : reveal, getColor: scheme },
      ...shared,
      // PathStyleExtension reads getOffset; PathLayer's props type does not list it.
      ...({ getOffset: (d: DrawnRoute) => d.offset } as object),
    }),
  ];
}

function meetingPinLayers(result: SolveOk, scheme: ColorScheme, origin?: [number, number, number]): Layer[] {
  const tokens = mapThemeTokens(scheme);
  const m = result.meeting;
  const data = cachedMeetingDatum(m);
  const at = (d: typeof m): LonLat => [d.lon, d.lat];
  const atOffset = origin
    ? (d: typeof m): LonLat => [d.lon - origin[0], d.lat - origin[1]]
    : at;
  // Share LNGLAT_OFFSETS + DataFilterExtension(2) with frontier-* to avoid an extra ScatterplotLayer shader compile.
  const sharedPin = origin
    ? {
        coordinateSystem: COORDINATE_SYSTEM.LNGLAT_OFFSETS,
        coordinateOrigin: origin,
        extensions: [filter2],
        filterRange: ALWAYS_PASS_2,
        getFilterValue: CONSTANT_FILTER_2,
      }
    : {};
  return [
    new ScatterplotLayer({
      id: "meeting-glow",
      data,
      getPosition: atOffset,
      getFillColor: scheme === "dark" ? [245, 185, 66, 68] : [217, 119, 6, 48],
      getRadius: MEETING_PIN_RADIUS_PX + 8,
      radiusUnits: "pixels",
      updateTriggers: { getFillColor: scheme, getPosition: origin ? `${origin[0]},${origin[1]}` : "abs" },
      ...sharedPin,
    }),
    new ScatterplotLayer({
      id: "meeting",
      data,
      getPosition: atOffset,
      getFillColor: tokens.meetingFill,
      getLineColor: tokens.meetingStroke,
      stroked: true,
      getRadius: MEETING_PIN_RADIUS_PX,
      radiusUnits: "pixels",
      lineWidthUnits: "pixels",
      getLineWidth: 2,
      updateTriggers: {
        getFillColor: scheme,
        getLineColor: scheme,
        getPosition: origin ? `${origin[0]},${origin[1]}` : "abs",
      },
      ...sharedPin,
    }),
    // ★ on the pin: it reads as the meeting point, above the basemap's own place names.
    new TextLayer({
      id: "meeting-star",
      data,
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
    getBackgroundColor: scheme === "dark" ? [15, 23, 34, 240] : [255, 255, 255, 248],
    backgroundPadding: [10, 4],
    backgroundBorderRadius: 12,
    updateTriggers: { getColor: scheme, getBackgroundColor: scheme },
  });
}

/** An empty title draws no label (the layer id stays, so layer order is stable). */
function meetingLabelLayer(result: SolveOk, title: string, scheme: ColorScheme): Layer {
  const tokens = mapThemeTokens(scheme);
  const m = result.meeting;
  return new TextLayer<typeof m>({
    id: "meeting-label",
    data: title === "" ? EMPTY_MEETING : cachedMeetingDatum(m),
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
    updateTriggers: { getColor: scheme, getBackgroundColor: scheme, getText: title },
  });
}

const EMPTY_MEETING: SolveOk["meeting"][] = [];

export { cachedRouteLabels };
