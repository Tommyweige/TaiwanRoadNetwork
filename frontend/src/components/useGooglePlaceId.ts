import { useEffect, useState } from "react";
import { getApi } from "../api/client";

const SYNTHETIC_NAMES = new Set(["目的地", "我的位置"]);
const cache = new Map<string, Promise<string | null>>();

function placeKey(name: string, lat: number, lon: number): string {
  return `${lat.toFixed(6)},${lon.toFixed(6)}|${name.trim().toLowerCase()}`;
}

/** Clear memoized lookups (used in tests). */
export function clearGooglePlaceIdCache(): void {
  cache.clear();
}

/**
 * Lazily resolves a named place to its Google Maps `place_id` via the backend's
 * free IDs-Only endpoint (`X-Goog-FieldMask: places.id`). Returns `null` while
 * loading, when unconfigured, or on any error so links fall back to exact coords.
 */
export function useGooglePlaceId(
  place: {
    name?: string | null;
    lat: number;
    lon: number;
    county?: string | null;
    district?: string | null;
    google_place_id?: string | null;
  } | null,
): string | null {
  const knownId = place?.google_place_id?.trim() || null;
  const name = place?.name?.trim() ?? "";
  const lat = place?.lat ?? 0;
  const lon = place?.lon ?? 0;
  const county = place?.county ?? null;
  const district = place?.district ?? null;
  const eligible =
    knownId === null && place !== null && name.length > 0 && !SYNTHETIC_NAMES.has(name);
  const key = eligible ? placeKey(name, lat, lon) : "";

  const [resolved, setResolved] = useState<{ key: string; id: string | null }>({ key: "", id: null });

  useEffect(() => {
    if (!eligible || !key) return;
    let alive = true;
    let pending = cache.get(key);
    if (!pending) {
      pending = getApi()
        .then((api) =>
          api.resolveGooglePlaceId
            ? api.resolveGooglePlaceId({ name, lat, lon, county, district })
            : null,
        )
        .catch(() => null);
      cache.set(key, pending);
    }
    void pending.then((id) => {
      if (alive) setResolved({ key, id });
    });
    return () => {
      alive = false;
    };
  }, [eligible, key, name, lat, lon, county, district]);

  if (knownId !== null) return knownId;
  return eligible && resolved.key === key ? resolved.id : null;
}
