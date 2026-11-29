import { describe, expect, it } from "vitest";
import { mockApi } from "./mockApi";

describe("mockApi search", () => {
  it("finds the same place from simplified or traditional input", async () => {
    const metro = await mockApi.suggest("地铁", [121.5659, 25.0408]);
    expect(metro.map((place) => place.name)).toContain("捷運市政府站");

    const traditional = await mockApi.suggest("捷運", [121.5659, 25.0408]);
    expect(traditional.map((place) => place.name)).toEqual(metro.map((place) => place.name));

    const taipei = await mockApi.suggest("臺北", [121.5645, 25.0336]);
    expect(taipei.map((place) => place.name)).toContain("台北101觀景台");

    const typed = await mockApi.suggest("台北", [121.5645, 25.0336]);
    expect(typed.map((place) => place.name)).toContain("台北101觀景台");

    const geocoded = await mockApi.geocode("地铁");
    expect(geocoded.map((place) => place.name)).toContain("捷運市政府站");
  });

  it("still matches a latin name without regard to case", async () => {
    const found = await mockApi.suggest("7-eleven", [121.5652, 25.033]);
    expect(found.map((place) => place.name)).toContain("7-Eleven 信義店");
  });
});
