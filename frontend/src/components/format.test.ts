import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPEED,
  SPEEDS,
  formatCoord,
  formatKm,
  formatLocation,
  formatMeters,
  formatMs,
  lighten,
  speedDurationMs,
} from "./format";

describe("format", () => {
  it("formats km with 2 decimals", () => {
    expect(formatKm(12345)).toBe("12.35 公里");
    expect(formatKm(0)).toBe("0.00 公里");
  });

  it("formats metres as whole numbers", () => {
    expect(formatMeters(123.6)).toBe("124 公尺");
    expect(formatMeters(0.4)).toBe("0 公尺");
  });

  it("formats county and district, falling back when the county is unknown", () => {
    expect(formatLocation("臺北市", "信義區")).toBe("臺北市 信義區");
    expect(formatLocation("臺北市", null)).toBe("臺北市");
    expect(formatLocation(null, null)).toBe("無法判斷縣市");
    expect(formatLocation(null, "信義區")).toBe("無法判斷縣市");
  });

  it("formats coordinates as lat, lon with 5 decimals", () => {
    expect(formatCoord(121.564512, 25.033968)).toBe("25.03397, 121.56451");
  });

  it("formats milliseconds", () => {
    expect(formatMs(12.345)).toBe("12.3 毫秒");
    expect(formatMs(1500)).toBe("1.50 秒");
  });

  it("offers slow, normal and fast animation speeds in that order", () => {
    expect(SPEEDS.map((s) => s.value)).toEqual(["slow", "normal", "fast"]);
    expect(SPEEDS.map((s) => s.label)).toEqual(["慢", "標準", "快"]);
  });

  it("defaults to the normal speed", () => {
    expect(DEFAULT_SPEED).toBe("normal");
  });

  it("maps each speed to its animation length", () => {
    expect(speedDurationMs("slow")).toBe(12000);
    expect(speedDurationMs("normal")).toBe(6000);
    expect(speedDurationMs("fast")).toBe(3000);
  });

  it("parses and lightens #RRGGBB colours to RGB", () => {
    expect(lighten("#000000", 0)).toEqual([0, 0, 0]);
    expect(lighten("#ff0000", 0.5)).toEqual([255, 128, 128]);
    expect(lighten("#204060", 1)).toEqual([255, 255, 255]);
  });
});
