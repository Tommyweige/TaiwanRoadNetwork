import { describe, expect, it } from "vitest";
import { labelBox, placeLabels, textWidth } from "./labelPlacement";

describe("textWidth", () => {
  it("counts CJK characters as a full em and others as about half", () => {
    expect(textWidth("台北", 10)).toBe(20);
    expect(textWidth("ab", 10)).toBeCloseTo(12);
    expect(textWidth("台b", 10)).toBeCloseTo(16);
  });
});

describe("labelBox", () => {
  it("centres a label on its offset anchor, padded", () => {
    const box = labelBox([100, 100], { text: "台北", size: 10, padding: [3, 1], offsetY: -14, baseline: "center" });
    expect(box).toEqual({ x0: 87, y0: 80, x1: 113, y1: 92 });
  });

  it("hangs a top-aligned label below its offset anchor", () => {
    const box = labelBox([100, 100], { text: "台北", size: 10, padding: [7, 4], offsetY: 20, baseline: "top" });
    expect(box).toEqual({ x0: 83, y0: 116, x1: 117, y1: 134 });
  });
});

describe("placeLabels", () => {
  const box = (key: string, priority: number, x0: number, y0: number, x1: number, y1: number) => ({
    key,
    priority,
    x0,
    y0,
    x1,
    y1,
  });

  it("keeps every label when none overlap", () => {
    const kept = placeLabels([box("a", 0, 0, 0, 10, 10), box("b", 0, 20, 0, 30, 10)]);
    expect([...kept].sort()).toEqual(["a", "b"]);
  });

  it("drops the lower-priority label of an overlapping pair, whatever the input order", () => {
    const low = box("low", 0, 0, 0, 10, 10);
    const high = box("high", 5, 5, 5, 15, 15);
    expect([...placeLabels([low, high])]).toEqual(["high"]);
    expect([...placeLabels([high, low])]).toEqual(["high"]);
  });

  it("keeps the earlier label when equal priorities overlap", () => {
    expect([...placeLabels([box("first", 1, 0, 0, 10, 10), box("second", 1, 5, 5, 15, 15)])]).toEqual(["first"]);
  });

  it("treats boxes that only touch as not overlapping", () => {
    const kept = placeLabels([box("a", 0, 0, 0, 10, 10), box("b", 0, 10, 0, 20, 10)]);
    expect(kept.size).toBe(2);
  });

  it("lets a dropped label free its space for later ones", () => {
    // high hides mid; low overlaps only mid, so low stays.
    const kept = placeLabels([
      box("high", 2, 0, 0, 10, 10),
      box("mid", 1, 8, 0, 18, 10),
      box("low", 0, 16, 0, 26, 10),
    ]);
    expect([...kept].sort()).toEqual(["high", "low"]);
  });
});
