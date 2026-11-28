import type { GeocodeResult } from "../types/api";
import { MAX_FRIENDS } from "./friends";

export type SearchMode = "meeting" | "route" | "fixed";

export interface PointState {
  hasDestination: boolean;
  hasSource: boolean;
  hasTarget: boolean;
  friendCount: number;
}

/** What picking a result will do in `mode` (mirrors a map click there). */
export function nextPointHint(mode: SearchMode, s: PointState): string {
  if (mode === "route") {
    if (!s.hasSource) return "設為起點";
    if (!s.hasTarget) return "設為終點";
    return "換成終點";
  }
  if (mode === "fixed" && !s.hasDestination) return "放為目的地";
  if (s.friendCount >= MAX_FRIENDS) return `人數已滿（${MAX_FRIENDS} 位）`;
  return mode === "fixed" ? "加入出發的人" : "加入朋友";
}

/** Matches the friend-name input's maxLength. */
const MAX_FRIEND_NAME = 20;

/** A picked place's name as a friend name: at most 20 characters. */
export function placeFriendName(name: string): string {
  return [...name].slice(0, MAX_FRIEND_NAME).join("");
}

/** 「名稱（地址）」, or just the name when there is no address. */
export function resultLabel(r: GeocodeResult): string {
  return r.address ? `${r.name}（${r.address}）` : r.name;
}

export const MAX_QUERY_LENGTH = 100;

/** Trimmed with whitespace runs collapsed to one space; null if blank or longer than MAX_QUERY_LENGTH characters. */
export function normalizeQuery(text: string): string | null {
  const q = text.trim().replace(/\s+/g, " ");
  if (q === "" || [...q].length > MAX_QUERY_LENGTH) return null;
  return q;
}

export type EnterAction = "search" | "pickFirst";

/** Enter in the search box: pick the first shown result when the list is showing and the (normalized) text is the query that produced it; otherwise run a new search. */
export function enterAction(listShowing: boolean, text: string, lastQuery: string | null): EnterAction {
  if (listShowing && lastQuery !== null && normalizeQuery(text) === lastQuery) return "pickFirst";
  return "search";
}
