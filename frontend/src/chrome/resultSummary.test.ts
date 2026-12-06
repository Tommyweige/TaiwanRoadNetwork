import { describe, expect, it } from "vitest";
import type { FriendResult, SolveOk } from "../types/api";
import { resultSummary } from "./resultSummary";

function friend(name: string, distance_m: number): FriendResult {
  return {
    friend_id: name,
    name,
    color: "#00E5FF",
    snapped_lon: 121.5,
    snapped_lat: 25,
    snap_distance_m: 10,
    distance_m,
    path: [],
    visited_nodes: 0,
    explored_edges: 0,
    execution_time_ms: 0,
  };
}

function solve(friends: FriendResult[], place: string | null): SolveOk {
  return {
    status: "ok",
    run_id: "run-1",
    objective: "min_sum",
    region_bbox: [121, 24, 122, 26],
    meeting: { node_id: 1, lon: 121.5, lat: 25, county: "臺北市", district: "信義區" },
    total_distance_m: 0,
    max_distance_m: 0,
    tie_note: "",
    friends,
    nearby_places: place
      ? [{ place_id: 1, name: place, category: "景點", lon: 121.5, lat: 25, distance_m: 40 }]
      : [],
    notes: [],
  };
}

describe("resultSummary", () => {
  it("titles a meeting by its place, not a nearby place, and lists every friend's drive time", () => {
    const line = resultSummary({
      kind: "meeting",
      result: solve([friend("小華", 8_000), friend("阿明", 2_000)], "象山"),
      destinationName: "不該用目的地",
    });

    expect(line).toEqual({ title: "集合點 · 臺北市 信義區", who: "阿明 約 3 分鐘、小華 約 12 分鐘", time: "" });
  });

  it("uses the county and district when a meeting has no nearby place", () => {
    const line = resultSummary({
      kind: "meeting",
      result: solve([friend("小華", 8_000)], null),
      destinationName: "目的地",
    });

    expect(line).toEqual({ title: "集合點 · 臺北市 信義區", who: "小華 約 12 分鐘", time: "" });
  });

  it("names the destination, the farthest friend, and that friend's drive time", () => {
    const line = resultSummary({
      kind: "fixed",
      result: solve([friend("阿明", 2_000), friend("小華", 8_000)], "象山"),
      destinationName: "公司",
    });

    expect(line).toEqual({ title: "到 公司", who: "阿明 約 3 分鐘、小華 約 12 分鐘", time: "" });
  });
});
