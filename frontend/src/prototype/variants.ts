/** Throwaway prototype: which visual style the playground renders (`?variant=A|B|C`). */
import type { StyleSpecification } from "maplibre-gl";
import type { LayerBuilder } from "../map/MapView";
import { osmStyle } from "../map/style";
import { buildLayersA, buildLayersB, buildLayersC } from "./variantLayers";
import "./prototype.css";

export type Variant = "A" | "B" | "C";

/** Cycle order for the switcher; null = the current UI. */
export const CYCLE: (Variant | null)[] = ["A", "B", "C", null];

export const VARIANT_NAMES: Record<Variant, string> = {
  A: "霓虹夜城",
  B: "搜尋波前",
  C: "明亮故事",
};

export function readVariant(): Variant | null {
  const v = new URLSearchParams(window.location.search).get("variant")?.toUpperCase();
  return v === "A" || v === "B" || v === "C" ? v : null;
}

export function writeVariant(v: Variant | null): void {
  const url = new URL(window.location.href);
  if (v) url.searchParams.set("variant", v);
  else url.searchParams.delete("variant");
  history.replaceState(null, "", url);
}

/** Same OSM raster source; only the raster paint changes. */
function tinted(paint: Record<string, number>): StyleSpecification {
  return {
    ...osmStyle,
    layers: [{ id: "osm", type: "raster", source: "osm", paint }],
  };
}

export interface VariantSpec {
  mapStyle: StyleSpecification;
  layerBuilder: LayerBuilder;
  /** Text on the draggable DOM markers; undefined keeps the full name. */
  markerLabel?: (name: string) => string;
}

export const VARIANT_SPECS: Record<Variant, VariantSpec> = {
  A: {
    mapStyle: tinted({
      "raster-brightness-min": 1,
      "raster-brightness-max": 0,
      "raster-saturation": -1,
      "raster-contrast": 0.15,
    }),
    layerBuilder: buildLayersA,
    markerLabel: (name) => Array.from(name.trim())[0] ?? "?",
  },
  B: {
    mapStyle: tinted({
      "raster-brightness-min": 0.85,
      "raster-brightness-max": 0,
      "raster-saturation": -1,
      "raster-contrast": 0.3,
    }),
    layerBuilder: buildLayersB,
  },
  C: {
    mapStyle: tinted({
      "raster-saturation": -0.8,
      "raster-brightness-min": 0.12,
      "raster-contrast": -0.15,
    }),
    layerBuilder: buildLayersC,
  },
};
