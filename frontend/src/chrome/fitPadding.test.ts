import { describe, expect, it } from "vitest";
import { fitPadding } from "./fitPadding";

describe("fitPadding", () => {
  it("clears the desktop toolbar and the right inspector at every sheet size", () => {
    const desktop = { top: 96, bottom: 48, left: 48, right: 392 };
    expect(fitPadding(false, "collapsed", 800)).toEqual(desktop);
    expect(fitPadding(false, "half", 800)).toEqual(desktop);
    expect(fitPadding(false, "expanded", 640)).toEqual(desktop);
  });

  it("clears the phone sheet: a short collapsed bar, and 45% of the viewport plus a margin otherwise", () => {
    expect(fitPadding(true, "collapsed", 800)).toEqual({ top: 72, bottom: 100, left: 56, right: 56 });
    expect(fitPadding(true, "half", 800)).toEqual({ top: 72, bottom: 376, left: 56, right: 56 });
    expect(fitPadding(true, "expanded", 800)).toEqual({ top: 72, bottom: 376, left: 56, right: 56 });
    expect(fitPadding(true, "half", 700)).toEqual({ top: 72, bottom: 331, left: 56, right: 56 });
  });
});
