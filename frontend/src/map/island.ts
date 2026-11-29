/**
 * Taiwan island, the only area the map can show or a place can be selected.
 * Same box as backend/app/coverage.py. Penghu, Kinmen, Matsu, and the mainland
 * are outside. Shoreline extremes, with a little sea so the coast stays inside:
 * 富貴角 25.2995, 鵝鑾鼻 21.9022, 國聖港 120.0358, 三貂角 122.0061.
 */
export const TAIWAN_ISLAND = {
  minLng: 120,
  minLat: 21.85,
  maxLng: 122.06,
  maxLat: 25.35,
} as const;

export const OFF_ISLAND_MESSAGE = "不在台灣本島，不能選，也不檢查";

const WORLD_TILE = 512;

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

function islandWorldSpan(): { lng: number; y: number } {
  return {
    lng: (TAIWAN_ISLAND.maxLng - TAIWAN_ISLAND.minLng) / 360,
    y: mercatorY(TAIWAN_ISLAND.minLat) - mercatorY(TAIWAN_ISLAND.maxLat),
  };
}

/** Furthest zoom-out at which a viewport of this size stays inside the island. Null until it has a size. */
export function islandMinZoom(width: number, height: number): number | null {
  if (!(width >= 1) || !(height >= 1)) return null;
  const span = islandWorldSpan();
  const zoomX = Math.log2(width / (span.lng * WORLD_TILE));
  const zoomY = Math.log2(height / (span.y * WORLD_TILE));
  return Math.max(zoomX, zoomY);
}

/** True when the viewport at `zoom` is no larger than the island on either axis. */
export function viewportWithinIsland(zoom: number, width: number, height: number): boolean {
  if (!(width >= 1) || !(height >= 1) || !Number.isFinite(zoom)) return false;
  const span = islandWorldSpan();
  const world = WORLD_TILE * 2 ** zoom;
  return width / world <= span.lng + 1e-9 && height / world <= span.y + 1e-9;
}
