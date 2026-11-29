import { describe, expect, it } from "vitest";
import { SPREAD_MS, coverRadiusM, searchCoverage, spreadOpacity, spreadRadiusM } from "./searchMotion";

const VIEW = [121.5, 25.0, 121.6, 25.1] as const;
const CENTRE = [121.55, 25.05] as const;

describe("search spread", () => {
  it("grows until it covers the view, then holds instead of shrinking", () => {
    expect(searchCoverage(0)).toBe(0);
    expect(searchCoverage(SPREAD_MS / 2)).toBeGreaterThan(0);
    expect(searchCoverage(SPREAD_MS / 2)).toBeLessThan(1);
    expect(searchCoverage(SPREAD_MS)).toBe(1);
    expect(searchCoverage(SPREAD_MS * 4)).toBe(1);

    const cover = coverRadiusM(CENTRE, VIEW);
    const start = spreadRadiusM(0, cover);
    const mid = spreadRadiusM(SPREAD_MS / 2, cover);
    const full = spreadRadiusM(SPREAD_MS, cover);
    expect(start).toBeCloseTo(cover * 0.08);
    expect(mid).toBeGreaterThan(start);
    expect(full).toBeCloseTo(cover);
    expect(spreadRadiusM(SPREAD_MS * 4, cover)).toBeCloseTo(cover);
    expect(spreadOpacity(SPREAD_MS)).toBeGreaterThan(spreadOpacity(0));
  });

  it("reaches the farther corner, so a point in the middle needs less than one in the corner", () => {
    const fromCentre = coverRadiusM(CENTRE, VIEW);
    const fromCorner = coverRadiusM([VIEW[0], VIEW[1]], VIEW);
    expect(fromCentre).toBeGreaterThan(1000);
    expect(fromCorner).toBeGreaterThan(fromCentre);
  });
});
