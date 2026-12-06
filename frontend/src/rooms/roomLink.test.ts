// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import {
  isMissingRoomError,
  pushHomePath,
  pushRoomPath,
  roomCodeFromPath,
  roomPathFor,
  roomInviteCopyText,
  roomShareUrl,
  ROOM_PATH_INVALID,
} from "./roomLink";
import { MSG_NO_ROOM } from "./protocol";

describe("roomCodeFromPath", () => {
  it("reads a four-digit code from /r/<code>", () => {
    expect(roomCodeFromPath("/r/0042")).toBe("0042");
    expect(roomCodeFromPath("/r/1234/")).toBe("1234");
    expect(roomCodeFromPath("/")).toBeNull();
    expect(roomCodeFromPath("/r/12")).toBe("invalid");
    expect(roomCodeFromPath("/r/ab12")).toBe("invalid");
    expect(roomCodeFromPath("/r/")).toBe("invalid");
    expect(roomCodeFromPath("/r")).toBe("invalid");
  });
});

describe("roomShareUrl", () => {
  it("uses the page origin and /r/<code>", () => {
    expect(roomShareUrl("https://taiwannetworkroad.tommypan.com", "5678")).toBe(
      "https://taiwannetworkroad.tommypan.com/r/5678",
    );
    expect(roomPathFor("5678")).toBe("/r/5678");
  });
});

describe("history helpers", () => {
  it("updates pathname without a full navigation", () => {
    const original = window.history.pushState;
    const calls: unknown[] = [];
    window.history.pushState = (...args) => {
      calls.push(args);
    };
    let pathname = "/";
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, get pathname() { return pathname; } },
    });
    try {
      pushRoomPath("0001");
      pathname = "/r/0001";
      pushHomePath();
    } finally {
      window.history.pushState = original;
    }
    expect(calls.length).toBe(2);
    expect(calls[0]).toEqual([null, "", "/r/0001"]);
    expect(calls[1]).toEqual([null, "", "/"]);
  });
});

describe("roomInviteCopyText", () => {
  it("includes the full URL and a one-line invite", () => {
    const text = roomInviteCopyText("https://example.test", "1234");
    expect(text).toContain("https://example.test/r/1234");
    expect(text).toContain("1234");
    expect(text.split("\n").length).toBeGreaterThanOrEqual(2);
  });
});

describe("isMissingRoomError", () => {
  it("recognises the room server's not-found text", () => {
    expect(isMissingRoomError(MSG_NO_ROOM)).toBe(true);
    expect(isMissingRoomError(ROOM_PATH_INVALID)).toBe(false);
  });
});