// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { motionDuration, scrollBehavior } from "./motion";

function matchMedia(matches: boolean) {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("prefers-reduced-motion") ? matches : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
    }) as MediaQueryList;
}

describe("motionDuration", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("keeps the given duration when reduced motion is not requested", () => {
    matchMedia(false);
    expect(motionDuration(800)).toBe(800);
  });

  it("returns zero when the user prefers reduced motion", () => {
    matchMedia(true);
    expect(motionDuration(1200)).toBe(0);
  });
});

describe("scrollBehavior", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("scrolls smoothly when reduced motion is not requested", () => {
    matchMedia(false);
    expect(scrollBehavior()).toBe("smooth");
  });

  it("jumps when the user prefers reduced motion", () => {
    matchMedia(true);
    expect(scrollBehavior()).toBe("auto");
  });
});
