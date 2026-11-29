import { describe, expect, it } from "vitest";
import { TAIWAN_ISLAND, islandFits, islandMinZoom, islandViewBounds, onTaiwanIsland } from "./island";

/** Shoreline extremes of Taiwan island, which stay selectable. */
const ON_ISLAND: Array<[string, number, number]> = [
  ["富貴角", 121.5369, 25.2995],
  ["鵝鑾鼻", 120.8528, 21.9022],
  ["國聖港", 120.0358, 23.1008],
  ["三貂角", 122.0061, 25.0099],
  ["台北車站", 121.517, 25.0478],
];

/** Penghu, Kinmen, Matsu, and the mainland stay outside the selectable area. */
const OFF_ISLAND: Array<[string, number, number]> = [
  ["澎湖馬公", 119.566, 23.569],
  ["金門", 118.317, 24.449],
  ["馬祖南竿", 119.95, 26.16],
  ["東引", 120.49, 26.37],
  ["廈門", 118.089, 24.479],
  ["平潭", 119.79, 25.5],
];

describe("onTaiwanIsland", () => {
  it.each(ON_ISLAND)("includes %s", (_name, lng, lat) => {
    expect(onTaiwanIsland(lng, lat)).toBe(true);
  });

  it.each(OFF_ISLAND)("excludes %s", (_name, lng, lat) => {
    expect(onTaiwanIsland(lng, lat)).toBe(false);
  });

  it("includes the edges of the island box and excludes the next step outside", () => {
    const { minLng, minLat, maxLng, maxLat } = TAIWAN_ISLAND;
    expect(onTaiwanIsland(minLng, 23.5)).toBe(true);
    expect(onTaiwanIsland(maxLng, 24)).toBe(true);
    expect(onTaiwanIsland(121, minLat)).toBe(true);
    expect(onTaiwanIsland(121.5, maxLat)).toBe(true);
    expect(onTaiwanIsland(minLng - 0.01, 23.5)).toBe(false);
    expect(onTaiwanIsland(maxLng + 0.01, 24)).toBe(false);
    expect(onTaiwanIsland(121, minLat - 0.01)).toBe(false);
    expect(onTaiwanIsland(121.5, maxLat + 0.01)).toBe(false);
  });
});

describe("islandMinZoom", () => {
  it("is absent until the map has a size", () => {
    expect(islandMinZoom(0, 768)).toBeNull();
    expect(islandMinZoom(1024, 0)).toBeNull();
    expect(islandViewBounds(0, 768)).toBeNull();
  });

  it.each([
    ["desktop", 1024, 768],
    ["wide", 1600, 400],
    ["tall", 400, 1200],
    ["phone", 390, 844],
  ])("fits the whole island in a %s viewport and crops it when zoomed further in", (_name, width, height) => {
    const zoom = islandMinZoom(width, height);
    expect(zoom).not.toBeNull();
    if (zoom === null) return;
    expect(islandFits(zoom, width, height)).toBe(true);
    expect(islandFits(zoom + 0.05, width, height)).toBe(false);

    const bounds = islandViewBounds(width, height);
    expect(bounds).not.toBeNull();
    if (bounds === null) return;
    const [[west, south], [east, north]] = bounds;
    expect(west).toBeLessThan(TAIWAN_ISLAND.minLng);
    expect(south).toBeLessThan(TAIWAN_ISLAND.minLat);
    expect(east).toBeGreaterThan(TAIWAN_ISLAND.maxLng);
    expect(north).toBeGreaterThan(TAIWAN_ISLAND.maxLat);
  });
});
