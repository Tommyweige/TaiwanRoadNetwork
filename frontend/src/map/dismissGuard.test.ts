import { describe, expect, it } from "vitest";
import { isDismissTap, markDismissTap } from "./dismissGuard";

describe("dismissGuard", () => {
  it("swallows the map click of the tap that closed a menu, and only that one", () => {
    markDismissTap(1000);
    expect(isDismissTap(1200)).toBe(true);
    expect(isDismissTap(1600)).toBe(false);
  });
});
