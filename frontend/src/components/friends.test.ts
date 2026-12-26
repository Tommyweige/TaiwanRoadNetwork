import { describe, expect, it } from "vitest";
import {
  FRIEND_COLORS,
  MAX_FRIENDS,
  addFriend,
  moveFriend,
  removeFriend,
  renameFriend,
  toFriendInputs,
  withFriendNames,
} from "./friends";
import type { Friend } from "./friends";
import type { FriendResult, SolveOk } from "../types/api";

function addN(n: number, start: Friend[] = []): Friend[] {
  let list = start;
  for (let i = 0; i < n; i++) {
    const r = addFriend(list, 121 + i * 0.01, 25);
    if (!r.ok) throw new Error("unexpected cap");
    list = r.friends;
  }
  return list;
}

describe("friend allocation", () => {
  it("names friends 朋友A, 朋友B, ... in order", () => {
    expect(addN(3).map((f) => f.name)).toEqual(["朋友A", "朋友B", "朋友C"]);
  });

  it("has 20 distinct colours and avoids MRT orange/green/red in primary slots 0..2", () => {
    expect(FRIEND_COLORS.slice(0, 10)).toEqual([
      "#00C3D0",
      "#6155F5",
      "#FF2D55",
      "#FF8D28",
      "#34C759",
      "#B02FC2",
      "#AC7F5E",
      "#00C0E8",
      "#00C8B3",
      "#0088FF",
    ]);
    expect(FRIEND_COLORS).toHaveLength(20);
    expect(new Set(FRIEND_COLORS).size).toBe(20);
    expect(new Set(addN(20).map((f) => f.color)).size).toBe(20);
  });

  it("stops at 20 with the Chinese message", () => {
    const full = addN(MAX_FRIENDS);
    const r = addFriend(full, 121, 25);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe("最多 20 位朋友");
  });

  it("reuses the smallest freed letter and its colour, with a new id", () => {
    const list = addN(3);
    const b = list[1]!;
    const r = addFriend(removeFriend(list, b.id), 121, 25);
    if (!r.ok) throw new Error("unexpected cap");
    const added = r.friends[r.friends.length - 1]!;
    expect(added.name).toBe("朋友B");
    expect(added.color).toBe(b.color);
    expect(added.id).not.toBe(b.id);
  });

  it("keeps the slot of a renamed friend taken", () => {
    const one = addN(1);
    const renamed = renameFriend(one, one[0]!.id, "小明");
    expect(renamed[0]!.name).toBe("小明");
    expect(addN(1, renamed)[1]!.name).toBe("朋友B");
  });

  it("assigns unique ids even after removals", () => {
    let list = addN(5);
    list = removeFriend(list, list[4]!.id);
    list = addN(1, list);
    expect(new Set(list.map((f) => f.id)).size).toBe(5);
  });

  it("moves only the given friend", () => {
    const list = addN(2);
    const moved = moveFriend(list, list[0]!.id, 120.5, 23.5);
    expect(moved[0]).toMatchObject({ lng: 120.5, lat: 23.5 });
    expect(moved[1]).toBe(list[1]);
  });

  it("builds the solve request entries", () => {
    const list = addN(1);
    expect(toFriendInputs(list)).toEqual([
      { friend_id: list[0]!.id, name: "朋友A", lat: 25, lng: 121, color: list[0]!.color },
    ]);
  });
});

function friendResult(friend_id: string, name: string): FriendResult {
  return {
    friend_id,
    name,
    color: "#000000",
    snapped_lon: 121,
    snapped_lat: 25,
    snap_distance_m: 3,
    distance_m: 1200,
    path: [
      [121, 25],
      [121.01, 25.01],
    ],
    visited_nodes: 10,
    explored_edges: 20,
    execution_time_ms: 1.5,
  };
}

function solveResult(friends: FriendResult[]): SolveOk {
  return {
    status: "ok",
    run_id: "run-1",
    objective: "min_sum",
    region_bbox: [120, 24, 122, 26],
    meeting: { node_id: 7, lon: 121.5, lat: 25.05, county: "臺北市", district: "大安區" },
    total_distance_m: 2400,
    max_distance_m: 1200,
    tie_note: "",
    friends,
    nearby_places: [],
    notes: [],
  };
}

describe("withFriendNames", () => {
  it("shows the current name of a renamed friend", () => {
    const list = addN(2);
    const result = solveResult([friendResult(list[0]!.id, "朋友A"), friendResult(list[1]!.id, "朋友B")]);
    const renamed = renameFriend(list, list[1]!.id, "小華");
    expect(withFriendNames(result, renamed).friends.map((f) => f.name)).toEqual(["朋友A", "小華"]);
  });

  it("leaves unmatched friend entries and every other field unchanged", () => {
    const list = addN(1);
    const ghost = friendResult("friend-gone", "舊朋友");
    const result = solveResult([friendResult(list[0]!.id, "朋友A"), ghost]);
    const out = withFriendNames(result, renameFriend(list, list[0]!.id, "小明"));
    expect(out.friends[0]).toEqual({ ...friendResult(list[0]!.id, "朋友A"), name: "小明" });
    expect(out.friends[1]).toBe(ghost);
    expect(out.meeting).toEqual({ node_id: 7, lon: 121.5, lat: 25.05, county: "臺北市", district: "大安區" });
    expect(out.total_distance_m).toBe(2400);
    expect(out.max_distance_m).toBe(1200);
    expect(out.friends[0]!.path).toEqual([
      [121, 25],
      [121.01, 25.01],
    ]);
    expect(out.friends[0]!.distance_m).toBe(1200);
  });

  it("does not mutate the input result", () => {
    const list = addN(1);
    const result = solveResult([friendResult(list[0]!.id, "朋友A")]);
    withFriendNames(result, renameFriend(list, list[0]!.id, "小明"));
    expect(result.friends[0]!.name).toBe("朋友A");
  });

  it("returns the same object when no name differs", () => {
    const list = addN(2);
    const result = solveResult([friendResult(list[0]!.id, "朋友A"), friendResult(list[1]!.id, "朋友B")]);
    expect(withFriendNames(result, list)).toBe(result);
  });
});
