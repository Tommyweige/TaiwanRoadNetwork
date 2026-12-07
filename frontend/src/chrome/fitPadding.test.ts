import { describe, expect, it } from "vitest";
import { fitPadding } from "./fitPadding";

describe("fitPadding", () => {
  it("clears the desktop toolbar and the right inspector at every sheet size", () => {
    const desktop = { top: 140, bottom: 60, left: 60, right: 424 };
    expect(fitPadding(false, "collapsed", 800)).toEqual(desktop);
    expect(fitPadding(false, "half", 800)).toEqual(desktop);
    expect(fitPadding(false, "expanded", 640)).toEqual(desktop);
  });

  it("leaves the right side of the map clear when the desktop inspector is collapsed", () => {
    expect(fitPadding(false, "half", 800, false)).toEqual({ top: 140, bottom: 60, left: 60, right: 60 });
  });

  it("clears the search capsule and the sheet at its current height", () => {
    // top 84 clears the capsule. Sheet: collapsed 208 (ready state, measured at 390px), half 46% of the viewport, expanded 62%.
    // bottom = that sheet height + its 8px inset + 16. Right matches left: map controls are in the … menu.
    expect(fitPadding(true, "collapsed", 800)).toEqual({ top: 84, bottom: 232, left: 44, right: 44 });
    expect(fitPadding(true, "half", 800)).toEqual({ top: 84, bottom: 392, left: 44, right: 44 });
    expect(fitPadding(true, "expanded", 800)).toEqual({ top: 84, bottom: 520, left: 44, right: 44 });
    expect(fitPadding(true, "half", 700)).toEqual({ top: 84, bottom: 346, left: 44, right: 44 });
    expect(fitPadding(true, "expanded", 640)).toEqual({ top: 84, bottom: 421, left: 44, right: 44 });
  });

  it("clears the two-row 到指定地點 capsule", () => {
    expect(fitPadding(true, "half", 800, true, true)).toEqual({ top: 134, bottom: 392, left: 44, right: 44 });
  });

  it("keeps the expanded phone sheet under the search capsule with the map still showing", () => {
    for (const viewport of [400, 640, 700, 800, 900]) {
      const pad = fitPadding(true, "expanded", viewport);
      const sheetHeight = pad.bottom - 8 - 16;
      const sheetTop = viewport - 8 - sheetHeight;
      expect(sheetTop).toBeGreaterThan(84);
      expect(sheetHeight).toBeLessThanOrEqual(Math.round(viewport * 0.62));
    }
  });

  it("leaves room for the room badge on a collapsed phone sheet in a room", () => {
    const alone = fitPadding(true, "collapsed", 844, true, false, false);
    const inRoom = fitPadding(true, "collapsed", 844, true, false, true);
    expect(inRoom.bottom - alone.bottom).toBe(50);
    expect(fitPadding(true, "half", 844, true, false, true).bottom).toBe(fitPadding(true, "half", 844).bottom);
  });
});
