import { describe, expect, it } from "vitest";
import { featherSegments, friendOffsets, regionEdgeFade } from "./searchStyle";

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

describe("featherSegments", () => {
  it("fades the piece that meets the clip and keeps the interior piece solid", () => {
    // One road from the middle of the box down to the south edge.
    const positions = Float64Array.from([5, 5, 5, 2.2, 5, 0]);
    const faded = featherSegments(positions, Uint32Array.from([0]), BOX, [90, 110, 140], 40);
    expect(faded.length).toBe(2);
    expect(Array.from(faded.colors.subarray(0, 4))).toEqual([90, 110, 140, 40]);
    expect(Array.from(faded.colors.subarray(12, 16))).toEqual([90, 110, 140, 20]);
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
