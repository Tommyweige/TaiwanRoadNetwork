import type { GeocodeResult, PlaceSuggestion, ViewBox } from "../types/api";
import { MAX_FRIENDS } from "./friends";

export type SearchMode = "meeting" | "route" | "fixed";

export type SearchTarget = "friend" | "destination" | "person" | "source" | "target";

export interface PointState {
  hasDestination: boolean;
  hasSource: boolean;
  hasTarget: boolean;
  friendCount: number;
}

/** Where a search pick goes before the user chooses otherwise. */
export function defaultTarget(mode: SearchMode, s: PointState): SearchTarget {
  if (mode === "meeting") return "friend";
  if (mode === "fixed") return s.hasDestination ? "person" : "destination";
  return s.hasSource ? "target" : "source";
}

/** Targets the user can place in `mode`. Meeting has only one. */
export function targetChoices(mode: SearchMode): SearchTarget[] {
  if (mode === "meeting") return ["friend"];
  if (mode === "fixed") return ["destination", "person"];
  return ["source", "target"];
}

/** Short name shown on the search target. */
export function targetLabel(t: SearchTarget): string {
  switch (t) {
    case "friend":
      return "加為朋友";
    case "destination":
      return "目的地";
    case "person":
      return "出發的人";
    case "source":
      return "起點";
    case "target":
      return "終點";
  }
}

/** Placeholder for the search field when `t` is the chosen target. */
export function targetPlaceholder(t: SearchTarget): string {
  switch (t) {
    case "friend":
      return "搜尋朋友的位置，例如 台北車站";
    case "destination":
      return "搜尋目的地，例如 台北車站";
    case "person":
      return "搜尋出發的人在哪，例如 台北車站";
    case "source":
      return "搜尋起點，例如 台北車站";
    case "target":
      return "搜尋終點，例如 台北車站";
  }
}

const FULL = `人數已滿（${MAX_FRIENDS} 位）`;

/** What picking a result will do for the chosen target. */
export function nextPointHint(target: SearchTarget, s: PointState): string {
  switch (target) {
    case "destination":
      return s.hasDestination ? "換成這個目的地" : "放為目的地";
    case "source":
      return s.hasSource ? "換成起點" : "設為起點";
    case "target":
      return s.hasTarget ? "換成終點" : "設為終點";
    case "friend":
      return s.friendCount >= MAX_FRIENDS ? FULL : "加入朋友";
    case "person":
      return s.friendCount >= MAX_FRIENDS ? FULL : "加入出發的人";
  }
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

/** Centre of Taiwan, used when the map has not reported a viewbox. [lng, lat]. */
export const TAIWAN_CENTER: [number, number] = [120.96, 23.7];

/** Midpoint of a viewbox, or Taiwan's centre when the map has no box. */
export function suggestionCenter(viewbox: ViewBox | null): [number, number] {
  if (viewbox == null) return TAIWAN_CENTER;
  const [minLng, minLat, maxLng, maxLat] = viewbox;
  return [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
}

/** 「{category} · {district or county}」, leaving out whichever part is missing. */
export function suggestionSubtitle(place: Pick<PlaceSuggestion, "category" | "county" | "district">): string {
  const where = place.district || place.county || "";
  if (place.category && where) return `${place.category} · ${where}`;
  return place.category || where;
}

/** Next highlighted suggestion. ArrowDown/ArrowUp wrap; with no highlight, Down starts at the first and Up at the last. */
export function nextSuggestionIndex(current: number | null, count: number, key: "ArrowDown" | "ArrowUp"): number {
  if (count <= 0) return 0;
  if (current === null) return key === "ArrowDown" ? 0 : count - 1;
  const step = key === "ArrowDown" ? 1 : -1;
  return (current + step + count) % count;
}

export type EnterAction = "search" | "pickFirst";

/** Enter in the search box: pick the first shown result when the list is showing and the (normalized) text is the query that produced it; otherwise run a new search. */
export function enterAction(listShowing: boolean, text: string, lastQuery: string | null): EnterAction {
  if (listShowing && lastQuery !== null && normalizeQuery(text) === lastQuery) return "pickFirst";
  return "search";
}
