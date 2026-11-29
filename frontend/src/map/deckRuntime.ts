/**
 * Everything that needs deck.gl, loaded with ``import()`` once the map exists, so the
 * first paint does not wait for deck.gl (about 40% of the app's JavaScript).
 */
import { MapLibreOverlay } from "@deck.gl/maplibre";
import { IconLayer } from "@deck.gl/layers";
import type { Friend } from "../components/friends";
import type { Bounds } from "./camera";
import { buildLayers } from "./layers";
import {
  SPREAD_BLEND,
  SPREAD_MASK_STOPS,
  coverRadiusM,
  spreadOpacity,
  spreadRadiusM,
} from "./searchMotion";

export { MapLibreOverlay, buildLayers };

function pulseColor(hex: string, opacity: number): [number, number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  const alpha = Math.round(255 * opacity);
  if (!Number.isFinite(n)) return [10, 132, 255, alpha];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

/**
 * Alpha mask for the search wave. White is only the mask; the friend colour tints it.
 * The middle is clear, so the dark basemap shows through. One image, reused every frame.
 */
let softDisk: { url: string; width: number; height: number } | null = null;

function softDiskIcon(): { url: string; width: number; height: number } | null {
  if (softDisk) return softDisk.url === "" ? null : softDisk;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    softDisk = { url: "", width: size, height: size };
    return null;
  }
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
export function spreadLayers(markers: Friend[], elapsedMs: number, view: Bounds) {
  const icon = softDiskIcon();
  if (!icon) return [];
  const opacity = spreadOpacity(elapsedMs);
  return [
    new IconLayer<Friend>({
      id: "search-spread",
      data: markers,
      getPosition: (marker) => [marker.lng, marker.lat],
      getIcon: () => icon,
      getColor: (marker) => pulseColor(marker.color, opacity),
      getSize: (marker) => 2 * spreadRadiusM(elapsedMs, coverRadiusM([marker.lng, marker.lat], view)),
      sizeUnits: "meters",
      alphaCutoff: 0,
      pickable: false,
      parameters: SPREAD_BLEND,
      updateTriggers: {
        getSize: elapsedMs,
        getColor: opacity,
      },
    }),
  ];
}
