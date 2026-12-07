// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import type { SolveOk } from "../types/api";
import {
  forgetRoomSolve,
  friendPointsOf,
  loadRoomSolve,
  roomFriendsMatchPoints,
  saveRoomSolve,
} from "./roomSolveStorage";

const RESULT: SolveOk = {
  status: "ok",
  run_id: "run-42",
  objective: "min_sum",
  region_bbox: [121.4, 24.9, 121.7, 25.1],
  meeting: { node_id: 1, lon: 121.55, lat: 25.04, county: "臺北市", district: "大安區", name: "抹茶王子" },
  total_distance_m: 6000,
  max_distance_m: 3200,
  tie_note: "",
  friends: [
    {
      friend_id: "f1",
      name: "陳媽媽",
      color: "#00E5FF",
      snapped_lon: 121.46,
      snapped_lat: 25.01,
      snap_distance_m: 2,
      distance_m: 3200,
      path: [
        [121.46, 25.01],
        [121.55, 25.04],
      ],
      visited_nodes: 100,
      explored_edges: 200,
      execution_time_ms: 5,
    },
  ],
  nearby_places: [],
  notes: [],
};

describe("roomSolveStorage", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("saves, loads, and forgets categories, objective, and result per room", () => {
    const friends = [
      { id: "f1", slot: 0, name: "陳媽媽", color: "#00E5FF", lng: 121.46, lat: 25.01, placed: true },
      { id: "f2", slot: 1, name: "小美", color: "#FF2BD6", lng: 121.56, lat: 25.03, placed: false },
    ];
    const points = friendPointsOf(friends);
    expect(points).toEqual([{ id: "f1", lng: 121.46, lat: 25.01 }]);

    saveRoomSolve("8098", {
      categories: ["cafe"],
      objective: "min_sum",
      result: RESULT,
      selectedShopId: "shop-1",
      previous: null,
      friendPoints: points,
    });

    const loaded = loadRoomSolve("8098");
    expect(loaded).not.toBeNull();
    expect(loaded!.categories).toEqual(["cafe"]);
    expect(loaded!.objective).toBe("min_sum");
    expect(loaded!.selectedShopId).toBe("shop-1");
    expect(loaded!.result?.meeting.name).toBe("抹茶王子");
    expect(loadRoomSolve("9999")).toBeNull();

    expect(roomFriendsMatchPoints(friends, loaded!.friendPoints)).toBe(true);
    expect(
      roomFriendsMatchPoints(
        [{ id: "f1", slot: 0, name: "改名", color: "#00E5FF", lng: 121.46, lat: 25.01, placed: true }],
        loaded!.friendPoints,
      ),
    ).toBe(true);
    expect(
      roomFriendsMatchPoints(
        [{ id: "f1", slot: 0, name: "陳媽媽", color: "#00E5FF", lng: 121.47, lat: 25.01, placed: true }],
        loaded!.friendPoints,
      ),
    ).toBe(false);

    forgetRoomSolve("8098");
    expect(loadRoomSolve("8098")).toBeNull();
  });
});
