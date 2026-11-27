/** Throwaway prototype: deck.gl layer builders for the three visual styles. */
import type { Layer } from "@deck.gl/core";
import { DataFilterExtension } from "@deck.gl/extensions";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import { formatLocation, lighten } from "../components/format";
import { frontierFilterRange, treeFilterRange } from "../map/binary";
import type { PreparedRun, SceneInput } from "../map/layers";
import type { FriendResult, NearbyPlace, SolveOk } from "../types/api";

type RGB = [number, number, number];
type Pos = [number, number];

const filter1 = new DataFilterExtension({ filterSize: 1 });
const filter2 = new DataFilterExtension({ filterSize: 2 });
const FONT = '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';

/** Additive blending so overlapping glows add up to white-hot. */
const ADDITIVE = {
  blend: true,
  blendColorOperation: "add",
  blendColorSrcFactor: "src-alpha",
  blendColorDstFactor: "one",
  blendAlphaOperation: "add",
  blendAlphaSrcFactor: "one",
  blendAlphaDstFactor: "one-minus-src-alpha",
  depthCompare: "always",
} as const;

/** Friend colour pushed toward white so dark slots still read on a dark map. */
export function neon(hex: string): RGB {
  return lighten(hex, 0.35);
}

function mixWhite(c: RGB, amount: number): RGB {
  return c.map((v) => Math.round(v + (255 - v) * amount)) as RGB;
}

export function meetingName(result: SolveOk, endLabel: string): string {
  if (endLabel !== "集合點") return endLabel;
  const place = result.nearby_places[0]?.name;
  const region = formatLocation(result.meeting.county, result.meeting.district);
  return place ? `${place}・${region}` : region;
}

export function kmText(m: number): string {
  return `${(m / 1000).toFixed(1)} km`;
}

// ---------- path cutting (draw-on) ----------

const cumCache = new Map<string, Float64Array>();

function cumulative(key: string, path: Pos[]): Float64Array {
  let c = cumCache.get(key);
  if (c) return c;
  c = new Float64Array(path.length);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1] as Pos;
    const b = path[i] as Pos;
    const k = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
    c[i] = (c[i - 1] as number) + Math.hypot((b[0] - a[0]) * k, b[1] - a[1]);
  }
  if (cumCache.size > 200) cumCache.clear();
  cumCache.set(key, c);
  return c;
}

/** The first `t` (0..1) of `path` by length, interpolating the last vertex. */
function cutPath(key: string, path: Pos[], t: number): Pos[] {
  if (t >= 1 || path.length < 2) return path;
  const c = cumulative(key, path);
  const target = (c[c.length - 1] as number) * Math.max(0, t);
  const out: Pos[] = [path[0] as Pos];
  for (let i = 1; i < path.length; i++) {
    const ci = c[i] as number;
    const prev = c[i - 1] as number;
    const a = path[i - 1] as Pos;
    const b = path[i] as Pos;
    if (ci >= target) {
      const f = ci > prev ? (target - prev) / (ci - prev) : 0;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      return out;
    }
    out.push(b);
  }
  return out;
}

function pointAt(key: string, path: Pos[], t: number): Pos {
  const cut = cutPath(key, path, t);
  return cut[cut.length - 1] as Pos;
}

// ---------- shared search layers ----------

function searchLayers(
  run: PreparedRun,
  stepOf: (id: string) => number,
  o: { treeWidth: number; treeAlpha: number; frontierRadius: number; frontierAlpha: number; opacity: number },
): Layer[] {
  const layers: Layer[] = [];
  for (const f of run.friends) {
    layers.push(
      new PathLayer({
        id: `tree-${f.friendId}`,
        data: f.tree,
        _pathType: "open",
        getColor: [...mixWhite(f.color, 0.35), o.treeAlpha],
        getWidth: o.treeWidth,
        widthUnits: "pixels",
        extensions: [filter1],
        filterRange: treeFilterRange(stepOf(f.friendId)),
        opacity: o.opacity,
      }),
    );
  }
  for (const f of run.friends) {
    layers.push(
      new ScatterplotLayer({
        id: `frontier-${f.friendId}`,
        data: f.frontier,
        getFillColor: [...f.light, o.frontierAlpha],
        getRadius: o.frontierRadius,
        radiusUnits: "pixels",
        extensions: [filter2],
        filterRange: frontierFilterRange(stepOf(f.friendId)),
        opacity: o.opacity,
      }),
    );
  }
  return layers;
}

// ---------- A 霓虹夜城 ----------

const DRAW_MS = 1500;
/** When each run's search finished (performance.now()); cleared on replay. */
const finishedAt = new WeakMap<PreparedRun, number>();

export function buildLayersA({ run, result, stepOf, finished, endLabel = "集合點" }: SceneInput) {
  const layers = searchLayers(run, stepOf, {
    treeWidth: 1,
    treeAlpha: 70,
    frontierRadius: 1.6,
    frontierAlpha: 120,
    opacity: finished ? 0.25 : 1,
  });
  if (!finished) {
    finishedAt.delete(run);
    return { layers };
  }
  const now = performance.now();
  let start = finishedAt.get(run);
  if (start === undefined) {
    start = now;
    finishedAt.set(run, start);
  }
  const raw = Math.min(1, (now - start) / DRAW_MS);
  const t = 1 - (1 - raw) ** 3; // ease-out
  const drawn = result.friends.map((f) => ({
    f,
    color: neon(f.color),
    path: cutPath(`${result.run_id}/${f.friend_id}`, f.path, t),
  }));
  type D = (typeof drawn)[number];
  layers.push(
    new PathLayer<D>({
      id: "a-glow-wide",
      data: drawn,
      getPath: (d) => d.path,
      getColor: (d) => [...d.color, 45],
      getWidth: 16,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      parameters: ADDITIVE,
      updateTriggers: { getPath: t },
    }),
    new PathLayer<D>({
      id: "a-glow-mid",
      data: drawn,
      getPath: (d) => d.path,
      getColor: (d) => [...d.color, 110],
      getWidth: 6,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      parameters: ADDITIVE,
      updateTriggers: { getPath: t },
    }),
    new PathLayer<D>({
      id: "a-core",
      data: drawn,
      getPath: (d) => d.path,
      getColor: (d) => [...mixWhite(d.color, 0.5), 255],
      getWidth: 2,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      updateTriggers: { getPath: t },
    }),
  );
  if (t >= 1) {
    // Chips sit 70% along each route, so they fan out instead of piling on the meeting point.
    const chips = result.friends.map((f) => ({
      f,
      pos: pointAt(`${result.run_id}/${f.friend_id}`, f.path, 0.7),
      color: neon(f.color),
    }));
    type C = (typeof chips)[number];
    layers.push(
      new TextLayer<C>({
        id: "a-chips",
        data: chips,
        getPosition: (d) => d.pos,
        getText: (d) => `${d.f.name} · ${kmText(d.f.distance_m)}`,
        characterSet: "auto",
        fontFamily: FONT,
        fontWeight: "bold",
        getSize: 13,
        getColor: [255, 255, 255, 255],
        background: true,
        getBackgroundColor: [12, 14, 24, 220],
        getBorderColor: (d) => [...d.color, 255],
        getBorderWidth: 1.5,
        backgroundPadding: [8, 4],
      }),
    );
  }
  const m = result.meeting;
  layers.push(
    new ScatterplotLayer({
      id: "a-pin-halo",
      data: [m],
      getPosition: (d: typeof m) => [d.lon, d.lat],
      getFillColor: [255, 80, 190, 70],
      getRadius: 20 * t,
      radiusUnits: "pixels",
      parameters: ADDITIVE,
    }),
    new ScatterplotLayer({
      id: "a-pin",
      data: [m],
      getPosition: (d: typeof m) => [d.lon, d.lat],
      getFillColor: [255, 255, 255, 255],
      getLineColor: [255, 60, 170, 255],
      stroked: true,
      getRadius: 8,
      radiusUnits: "pixels",
      lineWidthUnits: "pixels",
      getLineWidth: 3,
    }),
    new TextLayer({
      id: "a-pin-label",
      data: [m],
      getPosition: (d: typeof m) => [d.lon, d.lat],
      getText: () => meetingName(result, endLabel),
      characterSet: "auto",
      fontFamily: FONT,
      fontWeight: "bold",
      getSize: 14,
      getPixelOffset: [0, -30],
      getColor: [20, 10, 30, 255],
      background: true,
      getBackgroundColor: [255, 255, 255, 240],
      backgroundPadding: [10, 5],
      opacity: t,
    }),
  );
  // Keep redrawing until the routes have finished drawing on.
  return { layers, animating: raw < 1 };
}

// ---------- B 搜尋波前 ----------

export function buildLayersB({ run, result, stepOf, finished, endLabel = "集合點" }: SceneInput) {
  const layers: Layer[] = [
    new PathLayer({
      id: "roads",
      data: run.roads,
      _pathType: "open",
      getColor: [70, 90, 140, 90],
      getWidth: 1,
      widthUnits: "pixels",
    }),
  ];
  for (const f of run.friends) {
    const step = stepOf(f.friendId);
    // Recent window drawn bright; everything older fades.
    const win = Math.max(4, Math.round(step * 0.12));
    const recentFrom = Math.max(0, step - win);
    const col = mixWhite(f.color, 0.3);
    layers.push(
      new PathLayer({
        id: `b-tree-old-${f.friendId}`,
        data: f.tree,
        _pathType: "open",
        getColor: [...col, finished ? 60 : 45],
        getWidth: 1.2,
        widthUnits: "pixels",
        extensions: [filter1],
        filterRange: [0, recentFrom],
        parameters: ADDITIVE,
      }),
      new PathLayer({
        id: `b-tree-new-${f.friendId}`,
        data: f.tree,
        _pathType: "open",
        getColor: [...col, 220],
        getWidth: 2.5,
        widthUnits: "pixels",
        extensions: [filter1],
        filterRange: [recentFrom, step],
        parameters: ADDITIVE,
        visible: !finished,
      }),
    );
  }
  for (const f of run.friends) {
    const range = frontierFilterRange(stepOf(f.friendId));
    layers.push(
      new ScatterplotLayer({
        id: `b-front-halo-${f.friendId}`,
        data: f.frontier,
        getFillColor: [...f.light, 55],
        getRadius: 9,
        radiusUnits: "pixels",
        extensions: [filter2],
        filterRange: range,
        parameters: ADDITIVE,
      }),
      new ScatterplotLayer({
        id: `b-front-core-${f.friendId}`,
        data: f.frontier,
        getFillColor: [255, 255, 255, 230],
        getRadius: 1.8,
        radiusUnits: "pixels",
        extensions: [filter2],
        filterRange: range,
        parameters: ADDITIVE,
      }),
    );
  }
  if (finished) {
    layers.push(
      new PathLayer<FriendResult>({
        id: "b-final-glow",
        data: result.friends,
        getPath: (d) => d.path,
        getColor: (d) => [...neon(d.color), 90],
        getWidth: 10,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        parameters: ADDITIVE,
      }),
      new PathLayer<FriendResult>({
        id: "b-final",
        data: result.friends,
        getPath: (d) => d.path,
        getColor: [255, 255, 255, 255],
        getWidth: 2,
        widthUnits: "pixels",
      }),
      new ScatterplotLayer({
        id: "b-meeting",
        data: [result.meeting],
        getPosition: (d: SolveOk["meeting"]) => [d.lon, d.lat],
        getFillColor: [255, 230, 80, 255],
        getRadius: 9,
        radiusUnits: "pixels",
      }),
      new TextLayer({
        id: "b-meeting-label",
        data: [result.meeting],
        getPosition: (d: SolveOk["meeting"]) => [d.lon, d.lat],
        getText: () => meetingName(result, endLabel),
        characterSet: "auto",
        fontFamily: FONT,
        fontWeight: "bold",
        getSize: 13,
        getPixelOffset: [0, -22],
        getColor: [255, 230, 80, 255],
        background: true,
        getBackgroundColor: [0, 0, 0, 200],
        backgroundPadding: [6, 3],
      }),
    );
  }
  return { layers };
}

// ---------- C 明亮故事 ----------

export function buildLayersC({ run, result, stepOf, finished, endLabel = "集合點" }: SceneInput) {
  const layers = searchLayers(run, stepOf, {
    treeWidth: 2,
    treeAlpha: 150,
    frontierRadius: 3,
    frontierAlpha: 200,
    opacity: finished ? 0.2 : 0.85,
  });
  if (!finished) return { layers };
  const m = result.meeting;
  layers.push(
    new PathLayer<FriendResult>({
      id: "c-casing",
      data: result.friends,
      getPath: (d) => d.path,
      getColor: [255, 255, 255, 255],
      getWidth: 15,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
    }),
    new PathLayer<FriendResult>({
      id: "c-route",
      data: result.friends,
      getPath: (d) => d.path,
      getColor: (d) => [...lighten(d.color, 0.45), 255],
      getWidth: 9,
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
    }),
    new ScatterplotLayer<NearbyPlace>({
      id: "places",
      data: result.nearby_places,
      getPosition: (d) => [d.lon, d.lat],
      getFillColor: [255, 255, 255, 255],
      getLineColor: [120, 120, 140, 255],
      stroked: true,
      lineWidthUnits: "pixels",
      getLineWidth: 2,
      getRadius: 6,
      radiusUnits: "pixels",
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 190, 90, 255],
    }),
    new ScatterplotLayer({
      id: "c-meeting",
      data: [m],
      getPosition: (d: typeof m) => [d.lon, d.lat],
      getFillColor: [255, 140, 90, 255],
      getLineColor: [255, 255, 255, 255],
      stroked: true,
      getRadius: 12,
      radiusUnits: "pixels",
      lineWidthUnits: "pixels",
      getLineWidth: 4,
    }),
    new TextLayer({
      id: "c-meeting-label",
      data: [m],
      getPosition: (d: typeof m) => [d.lon, d.lat],
      getText: () => meetingName(result, endLabel),
      characterSet: "auto",
      fontFamily: FONT,
      fontWeight: "bold",
      getSize: 14,
      getPixelOffset: [0, -26],
      getColor: [60, 50, 70, 255],
      background: true,
      getBackgroundColor: [255, 255, 255, 245],
      getBorderColor: [255, 140, 90, 255],
      getBorderWidth: 1.5,
      backgroundPadding: [8, 4],
    }),
  );
  return { layers };
}
