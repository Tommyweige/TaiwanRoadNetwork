/**
 * Everything that needs deck.gl, loaded with ``import()`` once the map exists, so the
 * first paint does not wait for deck.gl (about 40% of the app's JavaScript).
 */
import { COORDINATE_SYSTEM, type Layer } from "@deck.gl/core";
import { DataFilterExtension, PathStyleExtension } from "@deck.gl/extensions";
import { MapLibreOverlay } from "@deck.gl/maplibre";
import { IconLayer, PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import type { Friend } from "../components/friends";
import { schemeRouteColor, type ColorScheme } from "../theme";
import type { Bounds } from "./camera";
import { buildLayers, cachedRouteLabels, visibleLabels } from "./layers";
import {
  SPREAD_BLEND,
  SPREAD_MASK_STOPS,
  coverRadiusM,
  spreadOpacity,
  spreadRadiusM,
} from "./searchMotion";

export { MapLibreOverlay, buildLayers, cachedRouteLabels, visibleLabels };

const warmFilter1 = new DataFilterExtension({ filterSize: 1 });
const warmFilter2 = new DataFilterExtension({ filterSize: 2 });
const warmPathOffset = new PathStyleExtension({ offset: true });
const WARM_ORIGIN: [number, number, number] = [121, 24, 0];

/**
 * Invisible 1-primitive layers that trigger WebGL shader compilation ahead of playback
 * (while the user is idle or waiting for the backend) so frame 1 does not stall for ~1.5s.
 */
export function warmupLayers(lite: boolean): Layer[] {
  const coord = lite
    ? { coordinateSystem: COORDINATE_SYSTEM.LNGLAT_OFFSETS, coordinateOrigin: WARM_ORIGIN }
    : {};
  const pt: [number, number] = lite ? [0, 0] : [121, 24];
  const pt2: [number, number] = lite ? [0.0001, 0] : [121.0001, 24];
  const layers: Layer[] = [
    new PathLayer({
      id: "warmup-path",
      data: [{ path: [pt, pt2] }],
      _pathType: "open",
      getPath: (d: { path: [number, number][] }) => d.path,
      getColor: [0, 0, 0, 0],
      getWidth: 1.5,
      widthUnits: "pixels",
      opacity: 0,
      pickable: false,
      extensions: [warmFilter1, warmPathOffset],
      filterRange: [0, 1],
      getFilterValue: 0,
      ...({ getOffset: 0 } as object),
      ...coord,
    }),
    new ScatterplotLayer({
      id: "warmup-scatter",
      data: [pt],
      getPosition: (d: [number, number]) => d,
      getFillColor: [0, 0, 0, 0],
      getRadius: 2.5,
      radiusUnits: "pixels",
      opacity: 0,
      pickable: false,
      extensions: [warmFilter2],
      filterRange: [
        [0, 1],
        [0.5, 2],
      ],
      getFilterValue: [0, 1],
      ...coord,
    }),
    new TextLayer({
      id: "warmup-text",
      data: [[121, 24]],
      getPosition: (d: [number, number]) => d,
      getText: () => "★",
      characterSet: ["★"],
      getColor: [0, 0, 0, 0],
      getBackgroundColor: [0, 0, 0, 0],
      background: true,
      getSize: 12,
      opacity: 0,
      pickable: false,
    }),
  ];
  const icon = softDiskIcon();
  if (icon) {
    layers.push(
      new IconLayer({
        id: "warmup-icon",
        data: [[121, 24]],
        getPosition: (d: [number, number]) => d,
        getIcon: () => icon,
        getColor: [0, 0, 0, 0],
        getSize: 1,
        sizeUnits: "meters",
        alphaCutoff: 0,
        opacity: 0,
        pickable: false,
        parameters: SPREAD_BLEND,
      }),
    );
  }
  return layers;
}

function pulseColor(hex: string, opacity: number, scheme: ColorScheme): [number, number, number, number] {
  const [r, g, b] = schemeRouteColor(hex, scheme);
  const alpha = Math.round(255 * opacity);
  return [r, g, b, alpha];
}

/**
 * Alpha mask for the search wave. White is only the mask; the friend colour tints it.
 * The middle is clear, so the dark basemap shows through. One image, reused every frame.
 */
let softDisk: { url: string; width: number; height: number } | null = null;

function softDiskIcon(): { url: string; width: number; height: number } | null {
  if (softDisk) return softDisk;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const mid = size / 2;
  const grad = ctx.createRadialGradient(mid, mid, 0, mid, mid, mid);
  for (const stop of SPREAD_MASK_STOPS) {
    grad.addColorStop(stop.at, `rgba(255,255,255,${stop.alpha})`);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  softDisk = { url: canvas.toDataURL(), width: size, height: size };
  return softDisk;
}

/** A soft ring from each point. The diameter reaches the farther edge of the view; the inside stays clear. */
export function spreadLayers(markers: Friend[], elapsedMs: number, view: Bounds, scheme: ColorScheme = "dark") {
  const icon = softDiskIcon();
  if (!icon) return [];
  const opacity = spreadOpacity(elapsedMs);
  return [
    new IconLayer<Friend>({
      id: "search-spread",
      data: markers,
      getPosition: (marker) => [marker.lng, marker.lat],
      getIcon: () => icon,
      getColor: (marker) => pulseColor(marker.color, opacity, scheme),
      getSize: (marker) => 2 * spreadRadiusM(elapsedMs, coverRadiusM([marker.lng, marker.lat], view)),
      sizeUnits: "meters",
      alphaCutoff: 0,
      pickable: false,
      parameters: SPREAD_BLEND,
      updateTriggers: {
        getSize: elapsedMs,
        getColor: [opacity, scheme],
      },
    }),
  ];
}
