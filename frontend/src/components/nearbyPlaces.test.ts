import { describe, expect, it } from "vitest";
import type { NearbyPlace } from "../types/api";
import { googleMapsPlaceUrl, placesNearestFirst } from "./nearbyPlaces";

function place(partial: Partial<NearbyPlace> & Pick<NearbyPlace, "name" | "distance_m">): NearbyPlace {
  return {
    place_id: partial.place_id ?? partial.name,
    name: partial.name,
    category: partial.category ?? "餐廳",
    lon: partial.lon ?? 121.5,
    lat: partial.lat ?? 25.0,
    distance_m: partial.distance_m,
  };
}

describe("placesNearestFirst", () => {
  it("orders 附近地點 from nearest to farthest and leaves the input alone", () => {
    const places = [
      place({ name: "遠的公園", category: "公園", distance_m: 300 }),
      place({ name: "近的咖啡", category: "咖啡店", distance_m: 10 }),
      place({ name: "中間的店", category: "餐廳", distance_m: 100 }),
    ];

    expect(placesNearestFirst(places).map((p) => p.name)).toEqual(["近的咖啡", "中間的店", "遠的公園"]);
    expect(places.map((p) => p.name)).toEqual(["遠的公園", "近的咖啡", "中間的店"]);
  });

  it("keeps the earlier place when two are the same distance", () => {
    const places = [
      place({ name: "先到的", distance_m: 40 }),
      place({ name: "後到的", distance_m: 40 }),
    ];

    expect(placesNearestFirst(places).map((p) => p.name)).toEqual(["先到的", "後到的"]);
  });

  it("returns an empty list when there are no places", () => {
    expect(placesNearestFirst([])).toEqual([]);
  });

  it("keeps every place the result has, past five, nearest first", () => {
    const places = [6, 1, 4, 2, 5, 3].map((n) => place({ name: `地點${n}`, distance_m: n * 10 }));

    expect(placesNearestFirst(places).map((p) => p.name)).toEqual([
      "地點1",
      "地點2",
      "地點3",
      "地點4",
      "地點5",
      "地點6",
    ]);
  });
});

describe("googleMapsPlaceUrl", () => {
  it("targets the resolved place name when named", () => {
    expect(googleMapsPlaceUrl({ name: "近的咖啡", lat: 25.041, lon: 121.551 })).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("近的咖啡")}`,
    );
  });

  it("encodes special characters in the place name", () => {
    expect(googleMapsPlaceUrl({ name: "A&B 咖啡", lat: 25.1, lon: 121.5 })).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("A&B 咖啡")}`,
    );
  });

  it("appends county and district context unless already in the name (台/臺 equivalent)", () => {
    expect(
      googleMapsPlaceUrl({ name: "紅鍋", county: "臺北市", district: "信義區", lat: 25.04, lon: 121.55 }),
    ).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("紅鍋 臺北市信義區")}`);

    expect(
      googleMapsPlaceUrl({ name: "台北市信義區公所", county: "臺北市", district: "信義區", lat: 25.03, lon: 121.56 }),
    ).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("台北市信義區公所")}`);
  });

  it("falls back to coordinates for unnamed road points and synthetic placeholders", () => {
    for (const name of [undefined, null, "", "   ", "目的地", "我的位置"]) {
      expect(googleMapsPlaceUrl({ name, lat: 25.041, lon: 121.551 })).toBe(
        "https://www.google.com/maps/search/?api=1&query=25.041,121.551",
      );
    }
  });

  it("includes query_place_id only when googlePlaceId is given, never OSM place_id", () => {
    const withOsmId = { name: "紅鍋", lat: 25.04, lon: 121.55, place_id: "node/12345" };
    expect(googleMapsPlaceUrl(withOsmId)).not.toContain("query_place_id");

    expect(
      googleMapsPlaceUrl({ name: "紅鍋", lat: 25.04, lon: 121.55, googlePlaceId: "ChIJ123" }),
    ).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("紅鍋")}&query_place_id=ChIJ123`);
  });
});
