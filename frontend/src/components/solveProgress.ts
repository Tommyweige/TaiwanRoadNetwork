/** User-visible solve phases; purely UI state. */
export type SolvePhase = "idle" | "computing" | "loading" | "preparing";

export function solveProgressLabel(
  phase: SolvePhase,
  waitSeconds: number,
  preparingPct: number | null,
): string | null {
  if (phase === "idle") return null;
  if (phase === "computing") {
    return waitSeconds >= 1 ? `正在計算最短路徑…已等待 ${waitSeconds} 秒` : "正在計算最短路徑…";
  }
  if (phase === "loading") return "正在載入搜尋動畫…";
  if (phase === "preparing") {
    if (preparingPct === null) return "正在準備搜尋動畫…";
    return `正在準備搜尋動畫…${preparingPct}%`;
  }
  return null;
}

export const SOLVE_TIMEOUT_MS = 30_000;

/** 0..100 for the solve-wait progress bar across phases. */
export function solveProgressPercent(
  phase: SolvePhase,
  waitSeconds: number,
  preparingPct: number | null,
): number | null {
  if (phase === "idle") return null;
  if (phase === "computing") {
    const ratio = Math.min(1, waitSeconds / (SOLVE_TIMEOUT_MS / 1000));
    return Math.max(3, Math.round(ratio * 45));
  }
  if (phase === "loading") return 55;
  if (phase === "preparing") {
    if (preparingPct === null) return 60;
    return Math.min(100, 60 + Math.round((preparingPct / 100) * 40));
  }
  return null;
}