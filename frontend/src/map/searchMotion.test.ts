import { describe, expect, it } from "vitest";
import {
  SPREAD_BLEND,
  SPREAD_MS,
  coverRadiusM,
  searchCoverage,
  spreadMaskAlpha,
  spreadOpacity,
  spreadRadiusM,
} from "./searchMotion";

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

  it("keeps the middle of the disk clear and paints only a soft ring", () => {
    const dark: [number, number, number] = [7, 9, 15];
    const white: [number, number, number] = [255, 255, 255];
    const tint = spreadOpacity(SPREAD_MS);
    const overDark = (mask: number): [number, number, number] => {
      const alpha = mask * tint;
      return [
        white[0] * alpha + dark[0] * (1 - alpha),
        white[1] * alpha + dark[1] * (1 - alpha),
        white[2] * alpha + dark[2] * (1 - alpha),
      ];
    };
    for (const fraction of [0, 0.25, 0.5, 0.9]) {
      expect(spreadMaskAlpha(fraction)).toBe(0);
      expect(overDark(spreadMaskAlpha(fraction))).toEqual(dark);
    }
    expect(spreadMaskAlpha(0.95)).toBeGreaterThan(0);
    expect(spreadMaskAlpha(0.95)).toBeLessThan(0.7);
    expect(spreadMaskAlpha(1)).toBe(0);
    const samples = 21;
    let painted = 0;
    for (let i = 0; i < samples; i++) {
      if (spreadMaskAlpha(i / (samples - 1)) > 0) painted += 1;
    }
    expect(painted).toBeGreaterThan(0);
    expect(painted).toBeLessThan(samples / 3);
  });

  it("lays the ring over the basemap instead of adding light onto it", () => {
    expect(SPREAD_BLEND).toMatchObject({
      blend: true,
      blendColorOperation: "add",
      blendColorSrcFactor: "src-alpha",
      blendColorDstFactor: "one-minus-src-alpha",
      blendAlphaOperation: "add",
      blendAlphaSrcFactor: "one",
      blendAlphaDstFactor: "one-minus-src-alpha",
    });
  });

  it("reaches the farther corner, so a point in the middle needs less than one in the corner", () => {
    const fromCentre = coverRadiusM(CENTRE, VIEW);
    const fromCorner = coverRadiusM([VIEW[0], VIEW[1]], VIEW);
    expect(fromCentre).toBeGreaterThan(1000);
    expect(fromCorner).toBeGreaterThan(fromCentre);
  });
});
