/**
 * Motion while a route is still being computed.
 * A soft ring grows from each point until it reaches the edge of the view, then holds.
 * The inside of the ring stays clear, so the dark basemap is not covered or lightened.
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

/**
 * Strength of the ring. The middle of the disk is masked out, so this tints only the ring.
 * It rises as the ring travels, and never becomes an opaque fill.
 */
export function spreadOpacity(elapsedMs: number): number {
  return 0.18 + 0.4 * searchCoverage(elapsedMs);
}

/**
 * Alpha of the search mask at a fraction of the disk radius (0 = centre, 1 = rim).
 * Clear through most of the disk, then a soft ring, then clear again so the rim has no hard edge.
 */
export const SPREAD_MASK_STOPS: readonly { at: number; alpha: number }[] = [
  { at: 0, alpha: 0 },
  { at: 0.9, alpha: 0 },
  { at: 0.95, alpha: 0.55 },
  { at: 1, alpha: 0 },
];

/** Alpha of the mask at `radiusFraction`. Values between stops are linear. */
export function spreadMaskAlpha(radiusFraction: number): number {
  const t = Math.min(1, Math.max(0, radiusFraction));
  const first = SPREAD_MASK_STOPS[0];
  if (!first || t <= first.at) return first?.alpha ?? 0;
  for (let i = 1; i < SPREAD_MASK_STOPS.length; i++) {
    const prev = SPREAD_MASK_STOPS[i - 1];
    const next = SPREAD_MASK_STOPS[i];
    if (!prev || !next || t > next.at) continue;
    const span = next.at - prev.at;
    const u = span === 0 ? 1 : (t - prev.at) / span;
    return prev.alpha + (next.alpha - prev.alpha) * u;
  }
  return SPREAD_MASK_STOPS[SPREAD_MASK_STOPS.length - 1]?.alpha ?? 0;
}

/**
 * Ordinary transparency. Adding the glow onto the map (destination factor "one")
 * stacks every friend's light and washes the dark basemap pale.
 */
export const SPREAD_BLEND = {
  blend: true,
  blendColorOperation: "add",
  blendColorSrcFactor: "src-alpha",
  blendColorDstFactor: "one-minus-src-alpha",
  blendAlphaOperation: "add",
  blendAlphaSrcFactor: "one",
  blendAlphaDstFactor: "one-minus-src-alpha",
} as const;
