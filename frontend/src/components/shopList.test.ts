import { describe, expect, it } from "vitest";
import type { FairShop } from "../types/api";
import { SHOP_LIST_TITLE, sortShopsForObjective, topShopBadge } from "./shopRanking";

function shop(name: string, total: number, max: number): FairShop {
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
});