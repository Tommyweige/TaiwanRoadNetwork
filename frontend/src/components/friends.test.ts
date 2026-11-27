import { describe, expect, it } from "vitest";
import {
  FRIEND_COLORS,
  MAX_FRIENDS,
  addFriend,
  moveFriend,
  removeFriend,
  renameFriend,
  toFriendInputs,
} from "./friends";
import type { Friend } from "./friends";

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

  it("has 10 distinct colours and gives 10 friends distinct colours", () => {
    expect(new Set(FRIEND_COLORS).size).toBe(10);
    expect(new Set(addN(10).map((f) => f.color)).size).toBe(10);
  });

  it("stops at 10 with the Chinese message", () => {
    const full = addN(MAX_FRIENDS);
    const r = addFriend(full, 121, 25);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toBe("最多 10 位朋友");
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
