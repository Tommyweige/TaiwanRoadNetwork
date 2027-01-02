import { describe, expect, it } from "vitest";
import type { FairShop } from "../types/api";
import { SHOP_LIST_TITLE, sortShopsForObjective, topShopBadge } from "./shopRanking";

function shop(
  name: string,
  total: number,
  max: number,
  totalDur?: number | null,
  maxDur?: number | null,
): FairShop {
  return {
    place_id: name,
    name,
    category: "火鍋",
    lon: 121,
    lat: 25,
    county: null,
    district: null,
    total_distance_m: total,
    max_distance_m: max,
    ...(totalDur !== undefined ? { total_duration_s: totalDur } : {}),
    ...(maxDur !== undefined ? { max_duration_s: maxDur } : {}),
    friends: [],
  };
}

describe("shopList", () => {
  it("titles and badges follow the objective", () => {
    expect(SHOP_LIST_TITLE.min_sum).toBe("總車程最短的店");
    expect(SHOP_LIST_TITLE.minimax).toBe("折衷推薦的店");
    expect(topShopBadge("min_sum")).toBe("最短總程");
    expect(topShopBadge("minimax")).toBe("最折衷");
  });

  it("sorts by total distance in 省時 and by max distance in 公平", () => {
    const shops = [shop("甲", 100, 80), shop("乙", 90, 95), shop("丙", 120, 50)];
    expect(sortShopsForObjective(shops, "min_sum").map((s) => s.name)).toEqual(["乙", "甲", "丙"]);
    expect(sortShopsForObjective(shops, "minimax").map((s) => s.name)).toEqual(["丙", "甲", "乙"]);
  });

  it("prefers duration_s over distance_m when all shops carry duration fields", () => {
    const shops = [
      shop("短但塞", 100, 60, 900, 600),
      shop("遠但順", 200, 120, 600, 350),
      shop("中", 150, 90, 700, 400),
    ];
    expect(sortShopsForObjective(shops, "min_sum").map((s) => s.name)).toEqual(["遠但順", "中", "短但塞"]);
    expect(sortShopsForObjective(shops, "minimax").map((s) => s.name)).toEqual(["遠但順", "中", "短但塞"]);
  });
});