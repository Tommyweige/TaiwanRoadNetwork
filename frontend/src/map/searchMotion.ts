/**
 * Motion while a route is still being computed.
 * The glow grows from each point until it covers the current view, then holds.
 * It does not shrink back into a small disk.
 */

type LngLat = readonly [number, number];
type Bounds = readonly [number, number, number, number];

/** How long the glow takes to reach the far edge of the view. */
export const SPREAD_MS = 2200;

const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LON_EQUATOR = 111_320;

/** 0 at the start, 1 once the spread has reached the view. Stays at 1 after that. */
export function searchCoverage(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / SPREAD_MS));
  return 1 - (1 - t) ** 2;
}

function metersBetween(a: readonly [number, number], b: readonly [number, number]): number {
  const lat = (((a[1] + b[1]) / 2) * Math.PI) / 180;
  const dx = (b[0] - a[0]) * M_PER_DEG_LON_EQUATOR * Math.cos(lat);
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/** Metres from `origin` to the farther corner of `bounds`. A disk of this radius covers the view. */
export function coverRadiusM(origin: LngLat, bounds: Bounds): number {
  const [west, south, east, north] = bounds;
  const corners: LngLat[] = [
    [west, south],
    [west, north],
    [east, south],
    [east, north],
  ];
  let farthest = 0;
  for (const corner of corners) {
    const distance = metersBetween(origin, corner);
    if (distance > farthest) farthest = distance;
  }
  return farthest;
}

/** Radius of the glow. Starts as a small fraction of the view and eases out to `coverM`. */
export function spreadRadiusM(elapsedMs: number, coverM: number): number {
  const start = coverM * 0.08;
  return start + (coverM - start) * searchCoverage(elapsedMs);
}

/** Centre strength. The rim of the disk is transparent, so this never draws a hard edge. */
export function spreadOpacity(elapsedMs: number): number {
  return 0.18 + 0.4 * searchCoverage(elapsedMs);
}
