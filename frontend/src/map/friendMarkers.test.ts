import { describe, expect, it } from "vitest";
import { avatarInitial, markerTitle } from "./friendMarkers";

describe("markerTitle", () => {
  it("says the marker can be dragged when there is no warning", () => {
    expect(markerTitle("小明")).toBe("小明（可拖曳）");
  });

  it("puts the reason after the name when there is a warning", () => {
    expect(markerTitle("小明", "離道路太遠")).toBe("小明：離道路太遠");
  });
});

describe("avatarInitial", () => {
  it("uses the suffix of a default 朋友 name, not the shared 朋", () => {
    expect(avatarInitial("朋友A")).toBe("A");
    expect(avatarInitial("朋友B")).toBe("B");
  });

  it("uses the first character of a custom name", () => {
    expect(avatarInitial("小明")).toBe("小");
  });

  it("falls back to ? when the name is blank", () => {
    expect(avatarInitial("   ")).toBe("?");
  });
});
