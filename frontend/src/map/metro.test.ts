import { describe, expect, it } from "vitest";
import type { MetroRoute } from "../types/api";
import { metroBeforeId, metroGeoJSON, metroLayerSpec, METRO_LAYER_ID } from "./metro";

const wenhu: MetroRoute = {
  id: "TRTC-BR",
  system: "臺北捷運",
  line_id: "BR",
  name: "文湖線",
  color: "#b57a25",
  paths: [
    [
      [121.56, 25.03],
      [121.57, 25.04],
    ],
  ],
};

describe("metroGeoJSON", () => {
  it("keeps the operator color on each line", () => {
    const collection = metroGeoJSON([wenhu]);
    expect(collection.features).toHaveLength(1);
    expect(collection.features[0]?.properties?.color).toBe("#b57a25");
    expect(collection.features[0]?.properties?.name).toBe("文湖線");
    expect(collection.features[0]?.geometry.coordinates).toEqual(wenhu.paths);
  });

  it("drops a route that has no drawable path", () => {
    const empty: MetroRoute = { ...wenhu, id: "TRTC-R", paths: [[[121.5, 25.0]]] };
    expect(metroGeoJSON([empty]).features).toEqual([]);
  });
});

describe("metroBeforeId", () => {
  it("sits above railway lines and under the first label after them", () => {
    const layers = [
      { id: "water_name", type: "symbol" },
      { id: "highway_minor", type: "line" },
      { id: "road_oneway", type: "symbol" },
      { id: "railway", type: "line" },
      { id: "railway_dashline", type: "line" },
      { id: "highway_name_other", type: "symbol" },
      { id: "place_city", type: "symbol" },
    ];
    expect(metroBeforeId(layers)).toBe("highway_name_other");
  });

  it("has no slot when the style has no railway layer", () => {
    expect(metroBeforeId([{ id: "place_city", type: "symbol" }])).toBeUndefined();
  });
});

describe("metroLayerSpec", () => {
  it("reads each feature's color and starts hidden when the toggle is off", () => {
    const spec = metroLayerSpec("none");
    expect(spec.id).toBe(METRO_LAYER_ID);
    expect(spec.paint["line-color"]).toEqual(["to-color", ["get", "color"]]);
    expect(spec.layout.visibility).toBe("none");
    expect(metroLayerSpec("visible").layout.visibility).toBe("visible");
  });
});
