import type { Objective } from "../types/api";

/** Shown on the objective toggle. Solver still uses min_sum / minimax. */
export const OBJECTIVE_LABEL: Record<Objective, string> = {
  min_sum: "省時",
  minimax: "公平",
};

export const OBJECTIVE_HELP: Record<Objective, string> = {
  min_sum: "讓大家加起來的總車程最少（人多的地方會比較近）",
  minimax: "讓開最久的那個人少開一點",
};

export const TWO_FRIEND_OBJECTIVE_NOTE = "兩個人時「省時」和「公平」結果一樣";

/** With two friends, min_sum and minimax pick the same point; use minimax (fair midpoint). */
export function effectiveMeetingObjective(friendCount: number, chosen: Objective): Objective {
  return friendCount === 2 ? "minimax" : chosen;
}

export function showObjectivePicker(friendCount: number): boolean {
  return friendCount >= 3;
}