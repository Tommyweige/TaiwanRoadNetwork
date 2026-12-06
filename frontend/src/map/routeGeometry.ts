/** Pure helpers for the route draw-on animation and its labels. */
import { formatKm, formatLocation } from "../components/format";
import type { SolveOk } from "../types/api";

export type LonLat = [number, number];

export interface RouteLabel {
  friendId: string;
  position: LonLat;
  text: string;
  color: string;
}

/** Planar lon/lat distance with longitude scaled by cos(lat); fine at city scale. */
function segmentLength(a: LonLat, b: LonLat): number {
  const meanLat = ((a[1] + b[1]) / 2) * (Math.PI / 180);
  const dx = (b[0] - a[0]) * Math.cos(meanLat);
  const dy = b[1] - a[1];
  return Math.hypot(dx, dy);
}

const cumulativeCache = new WeakMap<LonLat[], Float64Array>();

/** Cumulative planar distances along `path` (length === path.length), cached per path identity. */
function cumulativeDistances(path: LonLat[]): Float64Array {
  let cum = cumulativeCache.get(path);
  if (cum) return cum;
  cum = new Float64Array(path.length);
  for (let i = 1; i < path.length; i++) {
    cum[i] = (cum[i - 1] as number) + segmentLength(path[i - 1] as LonLat, path[i] as LonLat);
  }
  cumulativeCache.set(path, cum);
  return cum;
}

/**
 * Prefix of `path` covering `fraction` (clamped to 0..1, NaN as 0) of its total length;
 * the last point is interpolated inside the segment.
 */
export function trimPath(path: LonLat[], fraction: number): LonLat[] {
  const first = path[0];
  if (first === undefined) return [];
  const f = Number.isNaN(fraction) ? 0 : Math.min(1, Math.max(0, fraction));
  const start: LonLat = [first[0], first[1]];
  if (path.length === 1 || f === 0) return [start];
  if (f === 1) return path.map((p): LonLat => [p[0], p[1]]);

  const cum = cumulativeDistances(path);
  const total = cum[path.length - 1] as number;
  if (total === 0) return [start];

  const target = total * f;
  // Binary search for the first vertex whose cumulative distance >= target.
  let lo = 1;
  let hi = path.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((cum[mid] as number) < target) lo = mid + 1;
    else hi = mid;
  }

  const out: LonLat[] = new Array(lo + 1);
  for (let i = 0; i < lo; i++) {
    const p = path[i] as LonLat;
    out[i] = [p[0], p[1]];
  }
  const a = path[lo - 1] as LonLat;
  const b = path[lo] as LonLat;
  const prevDist = cum[lo - 1] as number;
  const segLen = (cum[lo] as number) - prevDist;
  const t = segLen === 0 ? 1 : (target - prevDist) / segLen;
  out[lo] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return out;
}

/** Fraction of the revealed route at which a friend's label sits: halfway keeps it clear of the end pin's label even on short routes. */
export const LABEL_AT = 0.5;

/** One label per friend, at LABEL_AT of its revealed route. Empty when reveal <= 0. */
export function routeLabels(result: SolveOk, reveal: number): RouteLabel[] {
  if (reveal <= 0) return [];
  const at = LABEL_AT * Math.min(1, reveal);
  return result.friends.map((friend) => {
    const trimmed = trimPath(friend.path, at);
    const tip = trimmed[trimmed.length - 1] ?? [result.meeting.lon, result.meeting.lat];
    return {
      friendId: friend.friend_id,
      position: [tip[0], tip[1]],
      text: `${friend.name} · ${formatKm(friend.distance_m)}`,
      color: friend.color,
    };
  });
}

/**
 * Meeting pin title: the chosen shop, else county + district, else 集合點. A nearby place is not
 * the meeting point, so it never names it; the result card's heading uses the same words.
 */
export function meetingTitle(result: SolveOk): string {
  const shop = result.meeting.name?.trim();
  if (shop) return shop;
  const { county, district } = result.meeting;
  return county ? formatLocation(county, district) : "集合點";
}

/** [minLon, minLat, maxLon, maxLat] around every friend's full route and the meeting point. */
export function routeBounds(result: SolveOk): [number, number, number, number] {
  const { lon, lat } = result.meeting;
  const box: [number, number, number, number] = [lon, lat, lon, lat];
  for (const friend of result.friends) {
    for (const [x, y] of friend.path) {
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
  }
  return box;
}