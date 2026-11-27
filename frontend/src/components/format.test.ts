import { describe, expect, it } from "vitest";
import { formatCoord, formatKm, formatLocation, formatMeters, formatMs, lighten, parseDurationSeconds } from "./format";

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

  it("parses the animation duration within 1..120 seconds", () => {
    expect(parseDurationSeconds("5")).toBe(5);
    expect(parseDurationSeconds("2.5")).toBe(2.5);
    expect(parseDurationSeconds("120")).toBe(120);
    expect(parseDurationSeconds("0")).toBeNull();
    expect(parseDurationSeconds("121")).toBeNull();
    expect(parseDurationSeconds("")).toBeNull();
    expect(parseDurationSeconds("abc")).toBeNull();
  });

  it("parses and lightens #RRGGBB colours to RGB", () => {
    expect(lighten("#000000", 0)).toEqual([0, 0, 0]);
    expect(lighten("#ff0000", 0.5)).toEqual([255, 128, 128]);
    expect(lighten("#204060", 1)).toEqual([255, 255, 255]);
  });
});
