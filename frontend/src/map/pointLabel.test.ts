import { describe, expect, it } from "vitest";
import { selectedPointLabel } from "./pointLabel";

describe("selectedPointLabel", () => {
  it("shows latitude, longitude, county, and district", () => {
    const label = selectedPointLabel({ lon: 121.55, lat: 25.04, county: "臺北市", district: "信義區" });

    expect(label.text).toContain("25.04000");
    expect(label.text).toContain("121.55000");
    expect(label.text).toContain("臺北市");
    expect(label.text).toContain("信義區");
  });

  it("opens Google Maps at the latitude and longitude", () => {
    const label = selectedPointLabel({ lon: 121.55, lat: 25.04, county: "臺北市", district: "信義區" });

    expect(label.href).toBe("https://www.google.com/maps/search/?api=1&query=25.04,121.55");
    expect(label.lon).toBe(121.55);
    expect(label.lat).toBe(25.04);
  });

  it("keeps the county when the district is missing", () => {
    expect(selectedPointLabel({ lon: 121.5, lat: 25, county: "臺北市", district: null }).text).toContain("臺北市");
  });

  it("says when the county is unknown", () => {
    expect(selectedPointLabel({ lon: 121.5, lat: 25, county: null, district: null }).text).toContain("無法判斷縣市");
  });
});
