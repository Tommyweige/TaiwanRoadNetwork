/**
 * Taiwan island is the only area a place can be selected. Same box as
 * backend/app/coverage.py. Penghu, Kinmen, Matsu, and the mainland are outside.
 * Shoreline extremes, with a little sea so the coast stays inside:
 * 富貴角 25.2995, 鵝鑾鼻 21.9022, 國聖港 120.0358, 三貂角 122.0061.
 *
 * The map's maxBounds are larger than this box. MapLibre will not show a view
 * bigger than maxBounds, so the bounds have to be loose enough that the whole
 * island fits at the furthest zoom-out. Selection stays on this box.
 */
export const TAIWAN_ISLAND = {
  minLng: 120,
  minLat: 21.85,
  maxLng: 122.06,
  maxLat: 25.35,
} as const;

export const OFF_ISLAND_MESSAGE = "不在台灣本島，不能選，也不檢查";

const WORLD_TILE = 512;
/** Extra pixels around the fitted view so MapLibre does not zoom back in. */
const VIEW_PAD_PX = 4;

export function onTaiwanIsland(lng: number, lat: number): boolean {
  return (
    lng >= TAIWAN_ISLAND.minLng &&
    lng <= TAIWAN_ISLAND.maxLng &&
    lat >= TAIWAN_ISLAND.minLat &&
    lat <= TAIWAN_ISLAND.maxLat
  );
}

/** Web Mercator Y, 0 at the north edge of the world and 1 at the south edge. */
function mercatorY(lat: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
}

function latFromMercatorY(y: number): number {
  const t = Math.exp((0.5 - y) * 4 * Math.PI);
  const sin = (t - 1) / (t + 1);
  return (Math.asin(sin) * 180) / Math.PI;
}

function islandWorldSpan(): { lng: number; y: number } {
  return {
    lng: (TAIWAN_ISLAND.maxLng - TAIWAN_ISLAND.minLng) / 360,
    y: mercatorY(TAIWAN_ISLAND.minLat) - mercatorY(TAIWAN_ISLAND.maxLat),
  };
}

/**
 * Furthest zoom-out at which this viewport still contains the whole island.
 * Null until the map has a size. Zooming in from here crops a side of the island.
 */
export function islandMinZoom(width: number, height: number): number | null {
  if (!(width >= 1) || !(height >= 1)) return null;
  const span = islandWorldSpan();
  const zoomX = Math.log2(width / (span.lng * WORLD_TILE));
  const zoomY = Math.log2(height / (span.y * WORLD_TILE));
  return Math.min(zoomX, zoomY);
}

/** True when the viewport at `zoom` is large enough to contain the island on both axes. */
export function islandFits(zoom: number, width: number, height: number): boolean {
  if (!(width >= 1) || !(height >= 1) || !Number.isFinite(zoom)) return false;
  const span = islandWorldSpan();
  const world = WORLD_TILE * 2 ** zoom;
  return width / world + 1e-9 >= span.lng && height / world + 1e-9 >= span.y;
}

/**
 * maxBounds for this viewport: the fitted view, centered on the island, with a
 * few pixels of slack so the island stays on screen and MapLibre does not
 * tighten the zoom. Null until the map has a size.
 */
export function islandViewBounds(
  width: number,
  height: number,
): [[number, number], [number, number]] | null {
  const zoom = islandMinZoom(width, height);
  if (zoom === null) return null;
  const world = WORLD_TILE * 2 ** zoom;
  const lngSpan = ((width + VIEW_PAD_PX * 2) / world) * 360;
  const ySpan = (height + VIEW_PAD_PX * 2) / world;
  const centerLng = (TAIWAN_ISLAND.minLng + TAIWAN_ISLAND.maxLng) / 2;
  const centerY = (mercatorY(TAIWAN_ISLAND.minLat) + mercatorY(TAIWAN_ISLAND.maxLat)) / 2;
  return [
    [centerLng - lngSpan / 2, latFromMercatorY(centerY + ySpan / 2)],
    [centerLng + lngSpan / 2, latFromMercatorY(centerY - ySpan / 2)],
  ];
}
