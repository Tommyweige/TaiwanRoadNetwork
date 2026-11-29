import { describe, expect, it } from "vitest";
import { normalizeRoomCode, parseServerMessage, roomSocketUrl } from "./protocol";

const friend = {
  id: "f1",
  slot: 0,
  name: "小明",
  color: "#00E5FF",
  lng: 121.5,
  lat: 25,
};

describe("roomSocketUrl", () => {
  it("uses ws on http and wss on https, on the page's own host", () => {
    expect(roomSocketUrl({ protocol: "http:", host: "localhost:5173" })).toBe("ws://localhost:5173/rooms/ws");
    expect(roomSocketUrl({ protocol: "https:", host: "192.168.1.8:5173" })).toBe("wss://192.168.1.8:5173/rooms/ws");
  });
});

describe("normalizeRoomCode", () => {
  it("accepts exactly four digits", () => {
    expect(normalizeRoomCode("0042")).toBe("0042");
    expect(normalizeRoomCode("42")).toBeNull();
    expect(normalizeRoomCode("12345")).toBeNull();
    expect(normalizeRoomCode("12a4")).toBeNull();
  });
});

describe("parseServerMessage", () => {
  it("reads a room snapshot", () => {
    expect(parseServerMessage({ op: "room", code: "0042", self_id: "f1", friends: [friend] })).toEqual({
      op: "room",
      code: "0042",
      selfId: "f1",
      friends: [friend],
    });
  });

  it("rejects a snapshot that does not include you, or a pin off Taiwan island", () => {
    expect(parseServerMessage({ op: "room", code: "0042", self_id: "missing", friends: [friend] })).toBeNull();
    expect(
      parseServerMessage({
        op: "friends",
        friends: [{ ...friend, lng: 100 }],
      }),
    ).toBeNull();
  });

  it("reads friend updates, errors, and leave", () => {
    expect(parseServerMessage({ op: "friends", friends: [friend] })).toEqual({ op: "friends", friends: [friend] });
    expect(parseServerMessage({ op: "error", message: "密碼不對" })).toEqual({ op: "error", message: "密碼不對" });
    expect(parseServerMessage({ op: "left" })).toEqual({ op: "left" });
    expect(parseServerMessage({ op: "nope" })).toBeNull();
  });
});
