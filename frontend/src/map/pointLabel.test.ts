import { describe, expect, it } from "vitest";
import { selectedPointLabel } from "./pointLabel";

describe("selectedPointLabel", () => {
  it("reads 縣市 區, then the road name, and leaves the coordinates out of the text", () => {
    const label = selectedPointLabel({
      lon: 121.54606,
      lat: 25.03103,
      county: "臺北市",
      district: "大安區",
      road: "大安路",
    });

    expect(label.text).toBe("臺北市 大安區 大安路");
  });

  it("opens Google Maps at the latitude and longitude when unnamed", () => {
    const label = selectedPointLabel({ lon: 121.55, lat: 25.04, county: "臺北市", district: "信義區", road: "信義路" });

    expect(label.href).toBe("https://www.google.com/maps/search/?api=1&query=25.04,121.55");
    expect(label.lon).toBe(121.55);
    expect(label.lat).toBe(25.04);
  });

  it("opens Google Maps directly on the resolved place when named", () => {
    const label = selectedPointLabel({
      lon: 121.563,
      lat: 25.033,
      county: "臺北市",
      district: "信義區",
      name: "臺北101/世貿站",
    });

    expect(label.text).toBe("臺北101/世貿站 臺北市 信義區");
    expect(label.href).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("臺北101/世貿站 臺北市信義區")}`,
    );
  });

  it("leaves the road off when the graph has no name", () => {
    expect(selectedPointLabel({ lon: 121.55, lat: 25.04, county: "臺北市", district: "信義區" }).text).toBe(
      "臺北市 信義區",
    );
    expect(selectedPointLabel({ lon: 121.55, lat: 25.04, county: "臺北市", district: "信義區", road: "  " }).text).toBe(
      "臺北市 信義區",
    );
  });

  it("keeps the county when the district is missing", () => {
    expect(selectedPointLabel({ lon: 121.5, lat: 25, county: "臺北市", district: null, road: "中山路" }).text).toBe(
      "臺北市 中山路",
    );
  });

  it("says when the county is unknown", () => {
    expect(selectedPointLabel({ lon: 121.5, lat: 25, county: null, district: null }).text).toBe("無法判斷縣市");
  });
});
