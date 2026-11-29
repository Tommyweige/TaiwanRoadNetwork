import { describe, expect, it } from "vitest";
import { activePseudocode, sameSearchNote } from "./teaching";

const SAME =
  "集合點要算出每位朋友到分析區域裡每個路口的道路距離，所以每人的已確定路口數一樣。A→B 路線到終點就停。";

describe("activePseudocode", () => {
  it("marks the start line before playback begins", () => {
    expect(activePseudocode(0, "idle")).toEqual(["init"]);
    expect(activePseudocode(0, "paused")).toEqual(["init"]);
  });

  it("marks extract, settle and relax while the search is in progress", () => {
    expect(activePseudocode(0, "playing")).toEqual(["extract", "settle", "relax"]);
    expect(activePseudocode(0.4, "playing")).toEqual(["extract", "settle", "relax"]);
    expect(activePseudocode(0.4, "paused")).toEqual(["extract", "settle", "relax"]);
  });

  it("marks the end line once the search is finished", () => {
    expect(activePseudocode(1, "finished")).toEqual(["done"]);
    expect(activePseudocode(1, "paused")).toEqual(["done"]);
  });
});

describe("sameSearchNote", () => {
  it("explains identical settled counts in meeting mode", () => {
    expect(sameSearchNote("meeting", [65673, 65673, 65673])).toBe(SAME);
  });

  it("stays quiet when the counts differ, there is only one friend, or the mode is not meeting", () => {
    expect(sameSearchNote("meeting", [10, 11])).toBeNull();
    expect(sameSearchNote("meeting", [10])).toBeNull();
    expect(sameSearchNote("meeting", [])).toBeNull();
    expect(sameSearchNote("route", [4, 4])).toBeNull();
    expect(sameSearchNote("fixed", [4, 4])).toBeNull();
  });
});
