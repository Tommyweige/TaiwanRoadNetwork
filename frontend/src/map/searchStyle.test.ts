import { describe, expect, it } from "vitest";
import { featherVertexColors, friendOffsets, regionEdgeFade } from "./searchStyle";

const BOX = [0, 0, 10, 10] as const;

describe("regionEdgeFade", () => {
  it("is clear on the boundary, half-faded halfway through the band, and solid past it", () => {
    expect(regionEdgeFade(0, 5, BOX)).toBe(0);
    // margin is 0.22 of the box, so x=1.1 is halfway across the band
    expect(regionEdgeFade(1.1, 5, BOX)).toBeCloseTo(0.5);
    expect(regionEdgeFade(5, 5, BOX)).toBe(1);
    expect(regionEdgeFade(2.2, 5, BOX)).toBe(1);
  });

  it("does not fade a region with no width or height", () => {
    expect(regionEdgeFade(0, 5, [0, 0, 0, 10])).toBe(1);
    expect(regionEdgeFade(5, 0, [0, 0, 10, 0])).toBe(1);
  });
});

describe("featherVertexColors", () => {
  it("keeps a bent road as one path and fades only the vertices that meet the clip", () => {
    // A road that is not axis-aligned: the geometry must stay these three points.
    const positions = Float64Array.from([5, 5, 5, 2.2, 6, 0]);
    const colors = featherVertexColors(positions, Uint32Array.from([0]), BOX, [90, 110, 140], 40);
    expect(colors.length).toBe(positions.length * 2);
    expect(Array.from(colors.subarray(0, 4))).toEqual([90, 110, 140, 40]);
    expect(colors[7]).toBe(20);
    expect(colors[11]).toBe(0);
  });
});

describe("friendOffsets", () => {
  it("keeps one friend on the road and spreads the others evenly to either side", () => {
    expect(friendOffsets(1)).toEqual([0]);
    expect(friendOffsets(2)).toEqual([-0.5, 0.5]);
    expect(friendOffsets(3)).toEqual([-1, 0, 1]);
    expect(friendOffsets(0)).toEqual([]);
  });
});
