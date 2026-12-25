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
 * Google Maps URL for a resolved place when a real place name is present,
 * falling back to `latitude,longitude` for unnamed road points or synthetic placeholders.
 */
export function googleMapsPlaceUrl(place: {
  name?: string | null;
  lat: number;
  lon: number;
  county?: string | null;
  district?: string | null;
  googlePlaceId?: string | null;
}): string {
  const trimmedName = place.name?.trim() ?? "";
  if (!trimmedName || SYNTHETIC_PLACE_NAMES.has(trimmedName)) {
    return `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}`;
  }
  const context = [place.county?.trim(), place.district?.trim()].filter(Boolean).join("");
  const placeQuery =
    context && !foldTai(trimmedName).includes(foldTai(context)) ? `${trimmedName} ${context}` : trimmedName;
  const googlePlaceId = place.googlePlaceId?.trim();
  const base = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeQuery)}`;
  return googlePlaceId ? `${base}&query_place_id=${encodeURIComponent(googlePlaceId)}` : base;
}
