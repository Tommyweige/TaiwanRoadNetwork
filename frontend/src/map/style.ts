import type { StyleSpecification } from "maplibre-gl";

export const TAIWAN_CENTER: [number, number] = [120.95, 23.7];
export const TAIWAN_ZOOM = 7;

export const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>（ODbL）';

/** OSM raster tiles, loaded only as the view needs them (no prefetching). */
export const osmStyle: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: OSM_ATTRIBUTION,
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};
