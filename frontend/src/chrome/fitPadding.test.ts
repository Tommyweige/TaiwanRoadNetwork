import { describe, expect, it } from "vitest";
import { fitPadding } from "./fitPadding";

describe("fitPadding", () => {
  it("clears the desktop toolbar and the right inspector at every sheet size", () => {
    const desktop = { top: 96, bottom: 48, left: 48, right: 392 };
    expect(fitPadding(false, "collapsed", 800)).toEqual(desktop);
    expect(fitPadding(false, "half", 800)).toEqual(desktop);
    expect(fitPadding(false, "expanded", 640)).toEqual(desktop);
  });

  it("leaves the right side of the map clear when the desktop inspector is collapsed", () => {
    expect(fitPadding(false, "half", 800, false)).toEqual({ top: 96, bottom: 48, left: 48, right: 72 });
  });

  it("clears the search capsule, the card at its current height, and the tab bar", () => {
    // top 96 clears the capsule. Card: collapsed 96, half 42% of the viewport, expanded viewport − capsule − tab bar.
    // bottom = that card height + tab bar (88) + 16.
    expect(fitPadding(true, "collapsed", 800)).toEqual({ top: 96, bottom: 200, left: 24, right: 72 });
    expect(fitPadding(true, "half", 800)).toEqual({ top: 96, bottom: 440, left: 24, right: 72 });
    expect(fitPadding(true, "expanded", 800)).toEqual({ top: 96, bottom: 720, left: 24, right: 72 });
    expect(fitPadding(true, "half", 700)).toEqual({ top: 96, bottom: 398, left: 24, right: 72 });
    expect(fitPadding(true, "expanded", 640)).toEqual({ top: 96, bottom: 560, left: 24, right: 72 });
  });
});
