import type { FairShop, Objective } from "../types/api";

export const SHOP_LIST_TITLE: Record<Objective, string> = {
  min_sum: "總車程最短的店",
  minimax: "折衷推薦的店",
};

/** Shops ranked for display; backend order is trusted but re-sorted when objective differs. */
export function sortShopsForObjective(shops: readonly FairShop[], objective: Objective): FairShop[] {
  const primary: keyof FairShop = objective === "min_sum" ? "total_distance_m" : "max_distance_m";
  return [...shops].sort((a, b) => {
    const diff = (a[primary] as number) - (b[primary] as number);
    if (diff !== 0) return diff;
    return a.total_distance_m - b.total_distance_m;
  });
}

/** Badge on the top-ranked shop for the active objective. */
export function topShopBadge(objective: Objective): string {
  return objective === "min_sum" ? "最短總程" : "最折衷";
}