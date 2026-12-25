import { describe, expect, it } from "vitest";
import type { FairShop, SolveOk } from "../types/api";
import { SHOP_CATEGORIES } from "./shopCategories";
import { applySelectedShop, selectedShop, shopShareText } from "./shops";

const HOTPOT: FairShop = {
  place_id: "hot",
  name: "紅鍋",
  category: "火鍋",
  lon: 121.55,
  lat: 25.04,
  county: "臺北市",
  district: "信義區",
  total_distance_m: 3000,
  max_distance_m: 2000,
  friends: [
    { friend_id: "a", name: "A", distance_m: 1000, path: [[121.5, 25.03], [121.55, 25.04]] },
    { friend_id: "b", name: "B", distance_m: 2000, path: [[121.51, 25.04], [121.55, 25.04]] },
  ],
};

const CAFE: FairShop = {
  ...HOTPOT,
  place_id: "cafe",
  name: "近的咖啡",
  category: "咖啡廳",
  lon: 121.56,
  lat: 25.05,
  total_distance_m: 9000,
  max_distance_m: 5000,
  friends: [
    { friend_id: "a", name: "A", distance_m: 4000, path: [[121.5, 25.03], [121.56, 25.05]] },
    { friend_id: "b", name: "B", distance_m: 5000, path: [[121.51, 25.04], [121.56, 25.05]] },
  ],
};

function result(): SolveOk {
  return {
    status: "ok",
    run_id: "run-1",
    objective: "min_sum",
    region_bbox: [121, 24, 122, 26],
    meeting: { node_id: 1, lon: 121.2, lat: 25.2, county: "舊", district: "區", road: "信義路", name: "紅鍋" },
    total_distance_m: 3000,
    max_distance_m: 2000,
    tie_note: "",
    friends: [
      {
        friend_id: "a",
        name: "A",
        color: "#4285F4",
        snapped_lon: 121.5,
        snapped_lat: 25.03,
        snap_distance_m: 1,
        distance_m: 1000,
        path: [[121.5, 25.03], [121.55, 25.04]],
        visited_nodes: 4,
        explored_edges: 5,
        execution_time_ms: 2,
      },
      {
        friend_id: "b",
        name: "B",
        color: "#DB4437",
        snapped_lon: 121.51,
        snapped_lat: 25.04,
        snap_distance_m: 1,
        distance_m: 2000,
        path: [[121.51, 25.04], [121.55, 25.04]],
        visited_nodes: 6,
        explored_edges: 7,
        execution_time_ms: 3,
      },
    ],
    nearby_places: [],
    shops: [HOTPOT, CAFE],
    notes: [],
  };
}

describe("shop categories", () => {
  it("lists the five kinds in the same order as the backend table", () => {
    expect(SHOP_CATEGORIES.map((cat) => cat.id)).toEqual([
      "hotpot",
      "yakiniku",
      "cafe",
      "convenience",
      "restaurant",
    ]);
    expect(SHOP_CATEGORIES.map((cat) => cat.label)).toEqual(["火鍋", "燒肉", "咖啡廳", "便利商店", "餐廳"]);
  });
});

describe("applySelectedShop", () => {
  it("draws the fairest shop until another is chosen", () => {
    const drawn = applySelectedShop(result(), null);
    expect(drawn.meeting.name).toBe("紅鍋");
    expect(drawn.meeting.road).toBe("信義路");
    expect(drawn.friends.map((friend) => friend.distance_m)).toEqual([1000, 2000]);
    expect(drawn.friends[0]?.visited_nodes).toBe(4);
  });

  it("switches routes to the tapped shop and drops the previous road name", () => {
    const drawn = applySelectedShop(result(), "cafe");
    expect(drawn.meeting).toMatchObject({ name: "近的咖啡", lon: 121.56, lat: 25.05, road: null });
    expect(drawn.total_distance_m).toBe(9000);
    expect(drawn.friends[1]?.path).toEqual([[121.51, 25.04], [121.56, 25.05]]);
    expect(drawn.friends[1]?.visited_nodes).toBe(6);
  });

  it("leaves an intersection result alone", () => {
    const plain = result();
    plain.shops = [];
    expect(applySelectedShop(plain, null)).toBe(plain);
  });
});

describe("selectedShop", () => {
  it("falls back to the first shop when the id is from another run", () => {
    expect(selectedShop([HOTPOT, CAFE], "missing")?.place_id).toBe("hot");
  });
});

describe("shopShareText", () => {
  it("names the shop, each friend's road distance, and a resolved Google Maps place link", () => {
    expect(shopShareText(HOTPOT)).toBe(
      `紅鍋（火鍋，臺北市 信義區）\nA 1.00 公里、B 2.00 公里\nhttps://www.google.com/maps/search/?api=1&query=${encodeURIComponent("紅鍋 臺北市信義區")}`,
    );
    expect(shopShareText(HOTPOT)).not.toContain("query_place_id");
  });
});
