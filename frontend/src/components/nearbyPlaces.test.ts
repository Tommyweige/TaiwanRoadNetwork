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
  it("opens Google Maps at the latitude and longitude", () => {
    expect(googleMapsPlaceUrl({ name: "近的咖啡", lat: 25.041, lon: 121.551 })).toBe(
      "https://www.google.com/maps/search/?api=1&query=25.041,121.551",
    );
  });

  it("keeps the coordinates when the name contains characters a URL would split on", () => {
    expect(googleMapsPlaceUrl({ name: "A&B 咖啡", lat: 25.1, lon: 121.5 })).toBe(
      "https://www.google.com/maps/search/?api=1&query=25.1,121.5",
    );
  });
});
