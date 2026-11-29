import type { FeatureCollection, MultiLineString } from "geojson";
import type { MetroRoute } from "../types/api";

/** MapLibre layer id. baseLayers groups this id under the 捷運 toggle. */
export const METRO_LAYER_ID = "metro-routes";
export const METRO_SOURCE_ID = "metro-routes";

export function metroGeoJSON(routes: MetroRoute[]): FeatureCollection<MultiLineString> {
  return {
    type: "FeatureCollection",
    features: routes
      .filter((route) => route.paths.some((path) => path.length >= 2))
      .map((route) => ({
        type: "Feature",
        properties: {
          id: route.id,
          system: route.system,
          line_id: route.line_id,
          name: route.name,
          color: route.color,
        },
        geometry: { type: "MultiLineString", coordinates: route.paths },
      })),
  };
}

/**
 * Slot the colored lines above the gray railway and the roads, and under the road-name
 * and place labels. The first symbol in the OpenFreeMap style is a water label, which
 * sits under the roads, so the slot is the first symbol after a railway layer.
 */
export function metroBeforeId(layers: { id: string; type: string }[]): string | undefined {
  let seenRail = false;
  for (const layer of layers) {
    if (layer.id.startsWith("railway")) seenRail = true;
    if (seenRail && layer.type === "symbol") return layer.id;
  }
  return undefined;
}

export function metroLayerSpec(visibility: "visible" | "none") {
  return {
    id: METRO_LAYER_ID,
    type: "line" as const,
    source: METRO_SOURCE_ID,
    layout: {
      visibility,
      "line-cap": "round" as const,
      "line-join": "round" as const,
    },
    paint: {
      "line-color": ["to-color", ["get", "color"]] as ["to-color", ["get", string]],
      "line-width": ["interpolate", ["linear"], ["zoom"], 7, 1.25, 11, 2.25, 14, 3.5, 16, 5] as [
        "interpolate",
        ["linear"],
        ["zoom"],
        ...number[],
      ],
    },
  };
}
