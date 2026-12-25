import { formatLocation } from "../components/format";
import { googleMapsPlaceUrl } from "../components/nearbyPlaces";

export interface SelectedPoint {
  lat: number;
  lon: number;
  county: string | null;
  district: string | null;
  /** Road at the selected 路口, when the graph has a name for it. */
  road?: string | null;
  /** Shop name when the pin sits on a real shop. */
  name?: string | null;
  /** Optional verified Google Maps place_id (never an OSM id). */
  googlePlaceId?: string | null;
}

/** 縣市, 區, and the road name. Named places open Google Maps directly; road points fall back to coordinates. */
export function selectedPointLabel(point: SelectedPoint): {
  text: string;
  href: string;
  lon: number;
  lat: number;
} {
  const where = formatLocation(point.county, point.district);
  const road = point.road?.trim();
  const place = road ? `${where} ${road}` : where;
  const name = point.name?.trim();
  return {
    text: name ? `${name} ${place}` : place,
    href: googleMapsPlaceUrl(point),
    lon: point.lon,
    lat: point.lat,
  };
}
