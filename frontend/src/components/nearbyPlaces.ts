import type { NearbyPlace } from "../types/api";

/** 附近地點 from nearest to farthest. Equal distances keep their original order. */
export function placesNearestFirst(places: readonly NearbyPlace[]): NearbyPlace[] {
  return places
    .map((place, index) => ({ place, index }))
    .sort((a, b) => a.place.distance_m - b.place.distance_m || a.index - b.index)
    .map((row) => row.place);
}

const SYNTHETIC_PLACE_NAMES = new Set(["目的地", "我的位置"]);

function foldTai(value: string): string {
  return value.replace(/台/g, "臺");
}

/**
 * Google Maps URL for a place.
 * Always pins exact `latitude,longitude` unless a verified `googlePlaceId` is present,
 * so chain stores (e.g. 7-ELEVEN / 全家) never expand into a district-wide keyword search.
 */
export function googleMapsPlaceUrl(place: {
  name?: string | null;
  lat: number;
  lon: number;
  county?: string | null;
  district?: string | null;
  googlePlaceId?: string | null;
}): string {
  const googlePlaceId = place.googlePlaceId?.trim();
  const trimmedName = place.name?.trim() ?? "";
  if (googlePlaceId && trimmedName && !SYNTHETIC_PLACE_NAMES.has(trimmedName)) {
    const context = [place.county?.trim(), place.district?.trim()].filter(Boolean).join("");
    const placeQuery =
      context && !foldTai(trimmedName).includes(foldTai(context)) ? `${trimmedName} ${context}` : trimmedName;
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeQuery)}&query_place_id=${encodeURIComponent(googlePlaceId)}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}`;
}
