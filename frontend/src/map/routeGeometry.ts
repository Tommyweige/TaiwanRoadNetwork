/** Pure helpers for the route draw-on animation and its labels. */
import { formatKm } from "../components/format";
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

/**
 * Prefix of `path` covering `fraction` (clamped to 0..1, NaN as 0) of its total length;
 * the last point is interpolated inside the segment.
 */
export function trimPath(path: LonLat[], fraction: number): LonLat[] {
  const [first, ...rest] = path;
  if (first === undefined) return [];
  const f = Number.isNaN(fraction) ? 0 : Math.min(1, Math.max(0, fraction));
  const start: LonLat = [first[0], first[1]];
  if (rest.length === 0 || f === 0) return [start];
  if (f === 1) return path.map((p): LonLat => [p[0], p[1]]);

  const segments: { a: LonLat; b: LonLat; len: number }[] = [];
  let total = 0;
  let prev = first;
  for (const next of rest) {
    const len = segmentLength(prev, next);
    segments.push({ a: prev, b: next, len });
    total += len;
    prev = next;
  }
  if (total === 0) return [start];

  const target = total * f;
  const out: LonLat[] = [start];
  let covered = 0;
  for (const { a, b, len } of segments) {
    if (covered + len >= target) {
      const t = len === 0 ? 1 : (target - covered) / len;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      return out;
    }
    covered += len;
    out.push([b[0], b[1]]);
  }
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

/** Meeting pin title: the chosen shop, else the nearest place name, else county + district, else 集合點. */
export function meetingTitle(result: SolveOk): string {
  const shop = result.meeting.name?.trim();
  if (shop) return shop;
  const place = result.nearby_places[0];
  if (place?.name) return place.name;
  const location = `${result.meeting.county ?? ""}${result.meeting.district ?? ""}`;
  return location !== "" ? location : "集合點";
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