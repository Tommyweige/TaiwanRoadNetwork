import type { PlayerStatus } from "../animation/player";

export interface PseudoLine {
  id: string;
  text: string;
}

/** Dijkstra in the words a textbook uses, one line per thing the animation can point at. */
export const PSEUDOCODE: readonly PseudoLine[] = [
  { id: "init", text: "待確認 frontier ← {起點，距離 0}；已確定 settled ← 空" },
  { id: "extract", text: "取出待確認裡距離最短的路口" },
  { id: "settle", text: "把這個路口放進已確定（settled），距離定案" },
  { id: "relax", text: "沿每條出路做鬆弛（relaxation）：更近就更新，並放進待確認" },
  { id: "done", text: "待確認空了，搜尋結束" },
];

/**
 * Which pseudocode lines match the playback position.
 * The trace has no per-road relaxation, so the whole loop body lights up together.
 */
export function activePseudocode(progress: number, status: PlayerStatus): string[] {
  if (status === "finished" || progress >= 1) return ["done"];
  if (progress <= 0 && status !== "playing") return ["init"];
  return ["extract", "settle", "relax"];
}

const SAME_COUNT_NOTE =
  "集合點要算出每位朋友到分析區域裡每個路口的道路距離，所以每人的已確定路口數一樣。A→B 路線到終點就停。";

/** Why every friend shows the same settled count. Only meeting mode, and only when they really match. */
export function sameSearchNote(mode: "meeting" | "fixed" | "route", counts: number[]): string | null {
  if (mode !== "meeting" || counts.length < 2) return null;
  const first = counts[0];
  if (first === undefined || counts.some((count) => count !== first)) return null;
  return SAME_COUNT_NOTE;
}
