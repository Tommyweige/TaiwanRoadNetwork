import { describe, expect, it } from "vitest";
import {
  BASE_GROUPS,
  DEFAULT_CHOICE,
  groupOf,
  layerVisibility,
  loadChoice,
  saveChoice,
  type BaseGroup,
  type BaseLayerChoice,
} from "./baseLayers";

/** In-memory Storage stand-in. */
function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

function throwingStorage(): Storage {
  const fail = () => {
    throw new Error("blocked");
  };
  return { length: 0, clear: fail, getItem: fail, key: fail, removeItem: fail, setItem: fail };
}

describe("groupOf", () => {
  const cases: [string, BaseGroup | null][] = [
    ["water", "water"],
    ["waterway", "water"],
    ["water_name", "water"],
    ["highway_minor", "roads"],
    ["highway_motorway_inner", "roads"],
    ["road_area_pier", "roads"],
    ["road_pier", "roads"],
    ["aeroway-runway", "roads"],
    ["aeroway-area", "roads"],
    ["place_city", "cities"],
    ["place_city_large", "cities"],
    ["place_town", "cities"],
    ["place_state", "cities"],
    ["place_country_major", "cities"],
    ["place_country_other", "cities"],
    ["place_village", "villages"],
    ["place_suburb", "villages"],
    ["place_other", "villages"],
    ["landcover_wood", "green"],
    ["landuse_park", "green"],
    ["landuse_residential", "green"],
    ["highway_name_other", "roadNames"],
    ["highway_name_motorway", "roadNames"],
    ["road_oneway", "roadNames"],
    ["road_oneway_opposite", "roadNames"],
    ["railway", "rail"],
    ["railway_transit_dashline", "rail"],
    ["metro-routes", "metro"],
    ["metro-stations", null],
    ["building", "buildings"],
    ["boundary_state", "boundaries"],
    ["boundary_country_z0-4", "boundaries"],
    ["park", "green"],
    ["waterway_line_label", "water"],
    ["water_name_point_label", "water"],
    ["tunnel_motorway_inner", "roads"],
    ["highway_motorway_bridge_inner", "roads"],
    ["highway-name-major", "roadNames"],
    ["highway-shield-non-us", "roadNames"],
    ["label_city", "cities"],
    ["label_city_capital", "cities"],
    ["label_country_1", "cities"],
    ["label_village", "villages"],
    ["label_other", "villages"],
    ["boundary_2", "boundaries"],
    ["background", null],
    ["something_new", null],
  ];
  it.each(cases)("%s -> %s", (id, group) => {
    expect(groupOf(id)).toBe(group);
  });
});

describe("BASE_GROUPS / DEFAULT_CHOICE", () => {
  it("lists every group with its label and default", () => {
    expect(BASE_GROUPS).toEqual([
      { key: "water", label: "河流湖泊", defaultOn: true },
      { key: "roads", label: "底圖道路", defaultOn: true },
      { key: "cities", label: "城市地名", defaultOn: true },
      { key: "villages", label: "鄉鎮里名", defaultOn: true },
      { key: "green", label: "山林綠地", defaultOn: false },
      { key: "roadNames", label: "道路名稱", defaultOn: true },
      { key: "rail", label: "鐵路", defaultOn: false },
      { key: "metro", label: "捷運", defaultOn: false },
      { key: "buildings", label: "建築", defaultOn: false },
      { key: "boundaries", label: "行政界線", defaultOn: false },
    ]);
  });

  it("defaults match the table", () => {
    expect(DEFAULT_CHOICE).toEqual({
      water: true,
      roads: true,
      cities: true,
      villages: true,
      green: false,
      roadNames: true,
      rail: false,
      metro: false,
      metroStationNames: true,
      buildings: false,
      boundaries: false,
    });
  });

  it("shows station names only while 捷運 is on and the 站名 choice is on", () => {
    const ids = ["metro-routes", "metro-stations"];
    expect(layerVisibility(ids, { ...DEFAULT_CHOICE, metro: true })).toEqual({
      "metro-routes": "visible",
      "metro-stations": "visible",
    });
    expect(layerVisibility(ids, { ...DEFAULT_CHOICE, metro: true, metroStationNames: false })).toEqual({
      "metro-routes": "visible",
      "metro-stations": "none",
    });
    expect(layerVisibility(ids, { ...DEFAULT_CHOICE, metro: false })["metro-stations"]).toBe("none");
  });
});

describe("layerVisibility", () => {
  it("follows the choice and keeps ungrouped layers visible", () => {
    const ids = ["background", "water", "landuse_park", "highway_minor", "highway_name_other", "metro-routes", "mystery"];
    const choice: BaseLayerChoice = { ...DEFAULT_CHOICE, water: false, green: true, roadNames: false };
    expect(layerVisibility(ids, choice)).toEqual({
      background: "visible",
      water: "none",
      landuse_park: "visible",
      highway_minor: "visible",
      highway_name_other: "none",
      "metro-routes": "none",
      mystery: "visible",
    });
    expect(layerVisibility(["metro-routes"], { ...choice, metro: true })["metro-routes"]).toBe("visible");
  });
});

describe("loadChoice / saveChoice", () => {
  it("returns defaults when nothing is stored or storage is missing", () => {
    expect(loadChoice(memoryStorage())).toEqual(DEFAULT_CHOICE);
    expect(loadChoice(null)).toEqual(DEFAULT_CHOICE);
  });

  it("ignores a saved v1 choice and returns the new defaults", () => {
    const stored = JSON.stringify({ villages: false, roadNames: false, water: false });
    const storage = memoryStorage({ "baseLayers.v1": stored });
    expect(loadChoice(storage)).toEqual(DEFAULT_CHOICE);
    expect(storage.getItem("baseLayers.v1")).toBe(stored);
  });

  it("falls back on invalid JSON", () => {
    expect(loadChoice(memoryStorage({ "baseLayers.v2": "{nope" }))).toEqual(DEFAULT_CHOICE);
    expect(loadChoice(memoryStorage({ "baseLayers.v2": "[1,2]" }))).toEqual(DEFAULT_CHOICE);
    expect(loadChoice(memoryStorage({ "baseLayers.v2": "null" }))).toEqual(DEFAULT_CHOICE);
  });

  it("falls back when storage throws", () => {
    expect(loadChoice(throwingStorage())).toEqual(DEFAULT_CHOICE);
    expect(() => saveChoice(DEFAULT_CHOICE, throwingStorage())).not.toThrow();
  });

  it("fills missing or non-boolean keys from defaults", () => {
    const stored = JSON.stringify({ water: false, green: true, rail: "yes", extra: true });
    expect(loadChoice(memoryStorage({ "baseLayers.v2": stored }))).toEqual({
      ...DEFAULT_CHOICE,
      water: false,
      green: true,
    });
  });

  it("keeps station names on when an older choice never stored that switch", () => {
    const stored = JSON.stringify({ metro: true, metroStationNames: "yes" });
    expect(loadChoice(memoryStorage({ "baseLayers.v2": stored }))).toEqual({
      ...DEFAULT_CHOICE,
      metro: true,
    });
    const off = JSON.stringify({ metroStationNames: false });
    expect(loadChoice(memoryStorage({ "baseLayers.v2": off })).metroStationNames).toBe(false);
  });

  it("loads a saved v2 choice back and leaves a v1 entry alone", () => {
    const v1 = JSON.stringify({ villages: false });
    const storage = memoryStorage({ "baseLayers.v1": v1 });
    const choice: BaseLayerChoice = { ...DEFAULT_CHOICE, buildings: true, cities: false };
    saveChoice(choice, storage);
    expect(storage.getItem("baseLayers.v2")).toBe(JSON.stringify(choice));
    expect(storage.getItem("baseLayers.v1")).toBe(v1);
    expect(loadChoice(storage)).toEqual(choice);
  });
});
