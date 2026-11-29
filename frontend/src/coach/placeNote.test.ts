import { describe, expect, it } from "vitest";
import { placeNote, type Box } from "./placeNote";

const view = { width: 1200, height: 800 };
const note = { width: 260, height: 240 };

function box(left: number, top: number, width: number, height: number): Box {
  return { left, top, width, height };
}

describe("placeNote", () => {
  it("sits just below a control when there is room", () => {
    const placed = placeNote(box(40, 20, 120, 44), note, view);
    expect(placed).toEqual({ top: 72, left: 40 });
  });

  it("sits above a control that is near the bottom", () => {
    const placed = placeNote(box(40, 700, 120, 44), note, view);
    expect(placed.top).toBe(700 - 8 - note.height);
    expect(placed.left).toBe(40);
  });

  it("shifts left so a control at the right edge stays on screen", () => {
    const placed = placeNote(box(1100, 80, 80, 44), note, view);
    expect(placed.left + note.width).toBeLessThanOrEqual(view.width - 8);
    expect(placed.top).toBe(80 + 44 + 8);
  });

  it("insets a note on a control that covers the map instead of covering the center", () => {
    const placed = placeNote(box(0, 0, 1200, 800), note, view);
    expect(placed.top).toBe(88);
    expect(placed.left).toBe(16);
    expect(placed.top + note.height).toBeLessThan(view.height / 2);
  });
});
