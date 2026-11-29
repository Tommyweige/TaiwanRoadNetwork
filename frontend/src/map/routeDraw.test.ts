import { describe, expect, it } from "vitest";
import { shouldAnnounceRouteDraw } from "./routeDraw";

describe("shouldAnnounceRouteDraw", () => {
  it("announces only while a finished search is still drawing its routes", () => {
    expect(shouldAnnounceRouteDraw(true, 0, 1500)).toBe(true);
    expect(shouldAnnounceRouteDraw(true, 0.4, 1500)).toBe(true);
    expect(shouldAnnounceRouteDraw(true, 1, 1500)).toBe(false);
    expect(shouldAnnounceRouteDraw(false, 0, 1500)).toBe(false);
  });

  it("stays quiet when reduced motion makes the draw instant", () => {
    expect(shouldAnnounceRouteDraw(true, 0, 0)).toBe(false);
  });
});
