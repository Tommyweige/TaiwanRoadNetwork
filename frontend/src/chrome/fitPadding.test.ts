import { describe, expect, it } from "vitest";
import { fitPadding } from "./fitPadding";

describe("fitPadding", () => {
  it("clears the desktop toolbar and the right inspector at every sheet size", () => {
    const desktop = { top: 140, bottom: 60, left: 60, right: 360 };
    expect(fitPadding(false, "collapsed", 800)).toEqual(desktop);
    expect(fitPadding(false, "half", 800)).toEqual(desktop);
    expect(fitPadding(false, "expanded", 640)).toEqual(desktop);
  });

  it("leaves the right side of the map clear when the desktop inspector is collapsed", () => {
    expect(fitPadding(false, "half", 800, false)).toEqual({ top: 140, bottom: 60, left: 60, right: 60 });
  });

  it("clears the search capsule, the card at its current height, and the tab bar", () => {
    // top 96 clears the capsule. Card: collapsed 96, half 42% of the viewport, expanded 50%.
    // bottom = that card height + tab bar (88) + 16. Right matches left: map controls are in the … menu.
    expect(fitPadding(true, "collapsed", 800)).toEqual({ top: 100, bottom: 200, left: 24, right: 24 });
    expect(fitPadding(true, "half", 800)).toEqual({ top: 100, bottom: 440, left: 24, right: 24 });
    expect(fitPadding(true, "expanded", 800)).toEqual({ top: 100, bottom: 504, left: 24, right: 24 });
    expect(fitPadding(true, "half", 700)).toEqual({ top: 100, bottom: 398, left: 24, right: 24 });
    expect(fitPadding(true, "expanded", 640)).toEqual({ top: 100, bottom: 424, left: 24, right: 24 });
  });

  it("keeps the expanded phone sheet under the search capsule with the map still showing", () => {
    for (const viewport of [400, 640, 700, 800, 900]) {
      const pad = fitPadding(true, "expanded", viewport);
      const sheetHeight = pad.bottom - 88 - 16;
      const sheetTop = viewport - 88 - sheetHeight;
      expect(sheetTop).toBeGreaterThan(100);
      expect(sheetHeight).toBeLessThanOrEqual(Math.round(viewport * 0.5));
      expect(sheetHeight).toBeLessThan(viewport - 100 - 88);
    }
  });
});
