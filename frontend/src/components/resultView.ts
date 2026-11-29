import type { Objective, SolveOk } from "../types/api";
import { formatKm } from "./format";
import { OBJECTIVE_LABEL } from "./objective";

export const DRIVE_KMH = 40;
export const SNAP_NOTE_MIN_M = 50;

/** "約 N 分鐘" with N = Math.round(distance_m / 1000 / DRIVE_KMH * 60); "不到 1 分鐘" when that rounds to 0. Over 90 minutes: "約 H 小時 M 分鐘" (M omitted when 0). */
export function driveTimeText(distance_m: number): string {
  const minutes = Math.round((distance_m / 1000 / DRIVE_KMH) * 60);
  if (minutes <= 0) return "不到 1 分鐘";
  if (minutes <= 90) return `約 ${minutes} 分鐘`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `約 ${hours} 小時` : `約 ${hours} 小時 ${rest} 分鐘`;
}

/** null when snap_m <= SNAP_NOTE_MIN_M, else "從 N 公尺外最近的道路算起" with N = Math.round(snap_m). */
export function snapNote(snap_m: number): string | null {
  if (snap_m <= SNAP_NOTE_MIN_M) return null;
  return `從 ${Math.round(snap_m)} 公尺外最近的道路算起`;
}

export interface RankedFriend {
  friend_id: string;
  name: string;
  color: string;
  distance_m: number;
  distanceText: string;
  driveText: string;
  snapNote: string | null;
  farthest: boolean;
}

/** Friends sorted by distance ascending (stable for ties). */
export function rankFriends(result: SolveOk): RankedFriend[] {
  const ranked: RankedFriend[] = result.friends.map((friend) => ({
    friend_id: friend.friend_id,
    name: friend.name,
    color: friend.color,
    distance_m: friend.distance_m,
    distanceText: formatKm(friend.distance_m),
    driveText: driveTimeText(friend.distance_m),
    snapNote: snapNote(friend.snap_distance_m),
    farthest: false,
  }));
  ranked.sort((a, b) => a.distance_m - b.distance_m);
  if (ranked.length < 2) return ranked;
  const maxDistance = ranked[ranked.length - 1]?.distance_m;
  if (maxDistance === undefined) return ranked;
  for (const friend of ranked) friend.farthest = friend.distance_m === maxDistance;
  return ranked;
}

/** The farthest friend (last after ranking; first of a tie), or null when result.friends has fewer than 2 entries. */
export function farthestFriend(result: SolveOk): RankedFriend | null {
  if (result.friends.length < 2) return null;
  return rankFriends(result).find((friend) => friend.farthest) ?? null;
}

/** One line listing every friend's drive-time estimate. */
export function allDriveTimesSummary(result: SolveOk): string {
  return rankFriends(result)
    .map((friend) => `${friend.name} ${friend.driveText}`)
    .join("、");
}

/** Suggest minimax when min_sum leaves one person driving much farther than the median. */
export function travelImbalanceHint(result: SolveOk, objective: Objective): string | null {
  if (objective !== "min_sum" || result.friends.length < 2) return null;
  const distances = result.friends.map((friend) => friend.distance_m).sort((a, b) => a - b);
  const max = distances[distances.length - 1];
  const median = distances[Math.floor(distances.length / 2)];
  if (max === undefined || median === undefined || max <= 2 * median) return null;
  const far = farthestFriend(result);
  if (far === null) return null;
  return `最遠的 ${far.name} ${far.driveText}；若希望縮短最遠那段，可改用「${OBJECTIVE_LABEL.minimax}」。`;
}

/** Notes as shown on the card: drops any note containing "轉彎限制" (the page footer already says it), replaces any note containing "分析區域" with "只搜尋這幾個點周圍的道路", trims a trailing "。", removes duplicates (keeping the first), keeps order. */
export function cleanNotes(notes: string[]): string[] {
  const cleaned: string[] = [];
  for (const note of notes) {
    if (note.includes("轉彎限制")) continue;
    const text = note.includes("分析區域") ? "只搜尋這幾個點周圍的道路" : note.replace(/。$/, "");
    if (cleaned.includes(text)) continue;
    cleaned.push(text);
  }
  return cleaned;
}
