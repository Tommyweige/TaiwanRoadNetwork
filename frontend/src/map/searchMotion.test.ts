import { describe, expect, it } from "vitest";
import { searchPulse } from "./searchMotion";

describe("searchPulse", () => {
  it("grows and fades across one cycle, then starts again", () => {
    const start = searchPulse(0);
    const later = searchPulse(900);
    expect(later.radiusM).toBeGreaterThan(start.radiusM);
    expect(later.opacity).toBeLessThan(start.opacity);
    expect(searchPulse(1800)).toEqual(start);
  });
});
