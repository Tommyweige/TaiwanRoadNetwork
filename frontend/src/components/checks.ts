import type { SnapCheckPoint, SnapCheckResult } from "../types/api";
import { DESTINATION_ID, type Destination } from "./destination";
import { friendPlaced, type Friend } from "./friends";

export const SEARCH_SNAP_MAX_M = 2000;

/** A check result together with the coordinates that were checked. */
export interface PointCheck {
  lng: number;
  lat: number;
  result: SnapCheckResult;
}

export type Checks = Record<string, PointCheck>;

const DIFFERENT_ISLAND = "和其他人不在同一塊路網，車子到不了";

export function offRoadWarning(name: string, self: boolean): string {
  const trimmed = name.trim() || (self ? "你" : "這位");
  if (self) return "你的位置不在路邊，請重新放一次";
  return `${trimmed}的位置不在路邊，請他重新放一次`;
}

/** Points of a tab to send to /api/snap/check, in display order. Friend ids. */
export function meetingCheckPoints(friends: Friend[]): SnapCheckPoint[] {
  return friends
    .filter(friendPlaced)
    .map((friend) => ({ id: friend.id, lng: friend.lng, lat: friend.lat }));
}

/** DESTINATION_ID first when the destination is set, then friends. */
export function fixedCheckPoints(destination: Destination, friends: Friend[]): SnapCheckPoint[] {
  const friendsPoints = meetingCheckPoints(friends);
  if (destination === null) return friendsPoints;
  return [{ id: DESTINATION_ID, lng: destination.lng, lat: destination.lat }, ...friendsPoints];
}

/** Pair each sent point with its result by id. Results for unknown ids are ignored. */
export function toChecks(sent: SnapCheckPoint[], results: SnapCheckResult[]): Checks {
  const byId = new Map(results.map((result) => [result.id, result]));
  const checks: Checks = {};
  for (const sentPoint of sent) {
    const result = byId.get(sentPoint.id);
    if (result === undefined) continue;
    checks[sentPoint.id] = { lng: sentPoint.lng, lat: sentPoint.lat, result };
  }
  return checks;
}

/** Exact coordinate match. A moved point stays unchecked until the new response arrives. */
function currentCheck(point: SnapCheckPoint, checks: Checks): PointCheck | null {
  const check = checks[point.id];
  if (check === undefined || check.lng !== point.lng || check.lat !== point.lat) return null;
  return check;
}

/** Highest count wins. A tie takes the earliest island in `islands`, which is points order. */
function majorityIsland(islands: number[]): number | null {
  if (islands.length === 0) return null;
  const counts = new Map<number, number>();
  for (const island of islands) counts.set(island, (counts.get(island) ?? 0) + 1);
  let max = 0;
  for (const count of counts.values()) if (count > max) max = count;
  for (const island of islands) {
    if (counts.get(island) === max) return island;
  }
  return null;
}

/**
 * Reference island, or null when island warnings do not apply.
 * `referenceId` wins when that point's check is current and its island is set.
 * Otherwise the most common island among current, ok checks.
 */
function referenceIsland(points: SnapCheckPoint[], checks: Checks, referenceId: string | undefined): number | null {
  const current: { id: string; island: number; ok: boolean }[] = [];
  for (const point of points) {
    const check = currentCheck(point, checks);
    if (check === null || check.result.island === null) continue;
    current.push({ id: point.id, island: check.result.island, ok: check.result.ok });
  }
  if (current.length < 2) return null;

  if (referenceId !== undefined) {
    const named = current.find((item) => item.id === referenceId);
    if (named !== undefined) return named.island;
  }
  return majorityIsland(current.filter((item) => item.ok).map((item) => item.island));
}

/**
 * Warning per point id, only where the current coordinates equal the checked ones.
 * Too far beats an island mismatch. A null island is never an island warning.
 */
export function pointWarnings(
  points: SnapCheckPoint[],
  checks: Checks,
  referenceId?: string,
  names: Record<string, string> = {},
  selfId?: string | null,
): Record<string, string> {
  const warnings: Record<string, string> = {};
  const comparedTo = referenceIsland(points, checks, referenceId);
  for (const point of points) {
    const check = currentCheck(point, checks);
    if (check === null) continue;
    const { ok, island } = check.result;
    if (!ok) {
      const label = names[point.id] ?? point.id;
      warnings[point.id] = offRoadWarning(label, selfId !== null && selfId !== undefined && point.id === selfId);
      continue;
    }
    if (comparedTo !== null && island !== null && island !== comparedTo) {
      warnings[point.id] = DIFFERENT_ISLAND;
    }
  }
  return warnings;
}

/**
 * Where a search pick should go. Snap when the result has coordinates within SEARCH_SNAP_MAX_M.
 * The move is mentioned only when that distance is at least 1 metre.
 */
export function searchPlacement(
  lng: number,
  lat: number,
  result: SnapCheckResult | null,
): { lng: number; lat: number; message: string | null } {
  if (result === null) return { lng, lat, message: null };
  const { snap_distance_m: distance, snapped_lng: snappedLng, snapped_lat: snappedLat } = result;
  if (distance === null || snappedLng === null || snappedLat === null || distance > SEARCH_SNAP_MAX_M) {
    return { lng, lat, message: null };
  }
  const message = distance >= 1 ? `已移到最近的道路（${Math.round(distance)} 公尺）` : null;
  return { lng: snappedLng, lat: snappedLat, message };
}

/** One sentence for next to the solve button, or null when nothing in `order` is warned. */
export function warningSummary(
  warnings: Record<string, string>,
  _names: Record<string, string>,
  order: string[],
): string | null {
  const parts: string[] = [];
  for (const id of order) {
    const warning = warnings[id];
    if (warning === undefined) continue;
    parts.push(warning);
  }
  return parts.length === 0 ? null : parts.join("；");
}

/** Friend ids that are placed but currently off the road (not excluded). */
export function invalidPlacementIds(
  friends: Friend[],
  warnings: Record<string, string>,
  excluded: ReadonlySet<string>,
): string[] {
  return friends
    .filter((friend) => friendPlaced(friend) && !excluded.has(friend.id) && warnings[friend.id] !== undefined)
    .map((friend) => friend.id);
}

/** True when every listed point has a current check and at least one is off the road network. */
export function allPointsOffRoad(points: SnapCheckPoint[], checks: Checks): boolean {
  if (points.length === 0) return false;
  let checked = 0;
  for (const point of points) {
    const check = currentCheck(point, checks);
    if (check === null) return false;
    checked += 1;
    if (check.result.ok) return false;
  }
  return checked === points.length;
}
