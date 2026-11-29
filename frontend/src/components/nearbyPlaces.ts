import type { NearbyPlace } from "../types/api";

/** 附近地點 from nearest to farthest. Equal distances keep their original order. */
export function placesNearestFirst(places: readonly NearbyPlace[]): NearbyPlace[] {
  return places
    .map((place, index) => ({ place, index }))
    .sort((a, b) => a.place.distance_m - b.place.distance_m || a.index - b.index)
    .map((row) => row.place);
}

/**
 * Google Maps search at this place's coordinates. The query is `latitude,longitude`.
 * This is a link, not a Maps API call.
 */
export function googleMapsPlaceUrl(place: { name?: string; lat: number; lon: number }): string {
  return `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}`;
}
