import { describe, expect, it } from "vitest";
import type { FriendResult, RouteOk, SolveOk } from "../types/api";
import { cleanNotes, driveTimeText, farthestFriend, rankFriends, routeView, snapNote } from "./resultView";

function friend(
  over: Pick<FriendResult, "friend_id" | "name" | "color" | "distance_m" | "snap_distance_m">,
): FriendResult {
  return {
    snapped_lon: 121,
    snapped_lat: 25,
    path: [],
    visited_nodes: 0,
    explored_edges: 0,
    execution_time_ms: 0,
    ...over,
  };
}

function solve(friends: FriendResult[]): SolveOk {
  return {
    status: "ok",
    run_id: "run-1",
    objective: "min_sum",
    region_bbox: [120, 24, 122, 26],
    meeting: { node_id: 1, lon: 121, lat: 25, county: null, district: null },
    total_distance_m: 0,
    max_distance_m: 0,
    tie_note: "",
    friends,
    nearby_places: [],
    notes: [],
  };
}

describe("driveTimeText", () => {
  it("says under a minute when the estimate rounds to 0", () => {
    expect(driveTimeText(0)).toBe("不到 1 分鐘");
    expect(driveTimeText(300)).toBe("不到 1 分鐘");
  });

  it("states minutes up to 90, then hours, omitting a zero remainder", () => {
    expect(driveTimeText(20_000)).toBe("約 30 分鐘");
    expect(driveTimeText(40_000)).toBe("約 60 分鐘");
    expect(driveTimeText(60_000)).toBe("約 90 分鐘");
    expect(driveTimeText(80_000)).toBe("約 2 小時");
    expect(driveTimeText(100_000)).toBe("約 2 小時 30 分鐘");
  });
});

describe("snapNote", () => {
  it("is quiet at or under 50 m and otherwise names the rounded offset", () => {
    expect(snapNote(50)).toBeNull();
    expect(snapNote(4)).toBeNull();
    expect(snapNote(50.4)).toBe("從 50 公尺外最近的道路算起");
    expect(snapNote(51)).toBe("從 51 公尺外最近的道路算起");
    expect(snapNote(51.6)).toBe("從 52 公尺外最近的道路算起");
  });
});

describe("rankFriends", () => {
  it("sorts by road distance, keeps tie order, and marks every friend who shares the max", () => {
    const result = solve([
      friend({ friend_id: "a", name: "遠", color: "#111111", distance_m: 5000, snap_distance_m: 10 }),
      friend({ friend_id: "b", name: "近", color: "#222222", distance_m: 1000, snap_distance_m: 80 }),
      friend({ friend_id: "c", name: "同樣遠", color: "#333333", distance_m: 5000, snap_distance_m: 51 }),
      friend({ friend_id: "d", name: "中", color: "#444444", distance_m: 2000, snap_distance_m: 4 }),
      friend({ friend_id: "e", name: "另一個中", color: "#555555", distance_m: 2000, snap_distance_m: 50 }),
    ]);

    expect(rankFriends(result)).toEqual([
      {
        friend_id: "b",
        name: "近",
        color: "#222222",
        distance_m: 1000,
        distanceText: "1.00 公里",
        driveText: "約 2 分鐘",
        snapNote: "從 80 公尺外最近的道路算起",
        farthest: false,
      },
      {
        friend_id: "d",
        name: "中",
        color: "#444444",
        distance_m: 2000,
        distanceText: "2.00 公里",
        driveText: "約 3 分鐘",
        snapNote: null,
        farthest: false,
      },
      {
        friend_id: "e",
        name: "另一個中",
        color: "#555555",
        distance_m: 2000,
        distanceText: "2.00 公里",
        driveText: "約 3 分鐘",
        snapNote: null,
        farthest: false,
      },
      {
        friend_id: "a",
        name: "遠",
        color: "#111111",
        distance_m: 5000,
        distanceText: "5.00 公里",
        driveText: "約 8 分鐘",
        snapNote: null,
        farthest: true,
      },
      {
        friend_id: "c",
        name: "同樣遠",
        color: "#333333",
        distance_m: 5000,
        distanceText: "5.00 公里",
        driveText: "約 8 分鐘",
        snapNote: "從 51 公尺外最近的道路算起",
        farthest: true,
      },
    ]);
  });

  it("marks nobody farthest when there is only one friend", () => {
    const result = solve([
      friend({ friend_id: "only", name: "一人", color: "#abcdef", distance_m: 8000, snap_distance_m: 12 }),
    ]);

    expect(rankFriends(result)).toEqual([
      {
        friend_id: "only",
        name: "一人",
        color: "#abcdef",
        distance_m: 8000,
        distanceText: "8.00 公里",
        driveText: "約 12 分鐘",
        snapNote: null,
        farthest: false,
      },
    ]);
  });
});

describe("farthestFriend", () => {
  it("is null with fewer than two friends", () => {
    expect(farthestFriend(solve([]))).toBeNull();
    expect(
      farthestFriend(
        solve([friend({ friend_id: "only", name: "一人", color: "#abcdef", distance_m: 8000, snap_distance_m: 0 })]),
      ),
    ).toBeNull();
  });

  it("is the last after ranking, and the first friend when several share that distance", () => {
    const unique = solve([
      friend({ friend_id: "near", name: "近", color: "#111111", distance_m: 1000, snap_distance_m: 0 }),
      friend({ friend_id: "far", name: "遠", color: "#222222", distance_m: 4000, snap_distance_m: 0 }),
      friend({ friend_id: "mid", name: "中", color: "#333333", distance_m: 2000, snap_distance_m: 0 }),
    ]);
    expect(farthestFriend(unique)?.friend_id).toBe("far");

    const tied = solve([
      friend({ friend_id: "a", name: "遠", color: "#111111", distance_m: 5000, snap_distance_m: 10 }),
      friend({ friend_id: "b", name: "近", color: "#222222", distance_m: 1000, snap_distance_m: 0 }),
      friend({ friend_id: "c", name: "同樣遠", color: "#333333", distance_m: 5000, snap_distance_m: 51 }),
    ]);
    expect(farthestFriend(tied)).toEqual({
      friend_id: "a",
      name: "遠",
      color: "#111111",
      distance_m: 5000,
      distanceText: "5.00 公里",
      driveText: "約 8 分鐘",
      snapNote: null,
      farthest: true,
    });
  });
});

describe("cleanNotes", () => {
  it("drops turn limits, rewrites the search area, trims one period, and keeps the first of each duplicate", () => {
    expect(cleanNotes(["未考慮轉彎限制", "結果只限分析區域內", "未考慮轉彎限制。", "x。", "x"])).toEqual([
      "只搜尋這幾個點周圍的道路",
      "x",
    ]);
  });
});

describe("routeView", () => {
  it("composes distance, drive time, both snap notes, and cleaned notes", () => {
    const result: RouteOk = {
      status: "ok",
      run_id: "run-9",
      kind: "route",
      region_bbox: [121, 24, 122, 26],
      source: { snapped_lon: 121.5, snapped_lat: 25.0, snap_distance_m: 50 },
      target: { snapped_lon: 121.6, snapped_lat: 25.1, snap_distance_m: 51 },
      distance_m: 20_000,
      path: [],
      visited_nodes: 0,
      explored_edges: 0,
      execution_time_ms: 0,
      notes: ["未考慮轉彎限制", "結果只限分析區域內", "未考慮轉彎限制。", "x。", "x"],
    };

    expect(routeView(result)).toEqual({
      distanceText: "20.00 公里",
      driveText: "約 30 分鐘",
      sourceSnapNote: null,
      targetSnapNote: "從 51 公尺外最近的道路算起",
      notes: ["只搜尋這幾個點周圍的道路", "x"],
    });
  });
});
