import type { FairShop, Objective } from "../types/api";
import { hasFiniteDuration } from "./resultView";

export const SHOP_LIST_TITLE: Record<Objective, string> = {
  min_sum: "總車程最短的店",
  minimax: "折衷推薦的店",
};

function shopHasDuration(shop: FairShop): boolean {
  return hasFiniteDuration(shop.total_duration_s) && hasFiniteDuration(shop.max_duration_s);
}

/** Shops ranked for display; prefers duration_s when available on all shops, falling back to distance_m. */
export function sortShopsForObjective(shops: readonly FairShop[], objective: Objective): FairShop[] {
  const useDuration = shops.length > 0 && shops.every(shopHasDuration);
  const primary: keyof FairShop = useDuration
    ? objective === "min_sum"
      ? "total_duration_s"
      : "max_duration_s"
    : objective === "min_sum"
      ? "total_distance_m"
      : "max_distance_m";
  const secondary: keyof FairShop = useDuration
    ? objective === "min_sum"
      ? "max_duration_s"
      : "total_duration_s"
    : objective === "min_sum"
      ? "max_distance_m"
      : "total_distance_m";
  return [...shops].sort((a, b) => {
    const diff = (a[primary] as number) - (b[primary] as number);
    if (diff !== 0) return diff;
    const tie = (a[secondary] as number) - (b[secondary] as number);
    if (tie !== 0) return tie;
    return a.place_id.localeCompare(b.place_id);
  });
}

/** Badge on the top-ranked shop for the active objective. */
export function topShopBadge(objective: Objective): string {
  return objective === "min_sum" ? "最短總程" : "最折衷";
}