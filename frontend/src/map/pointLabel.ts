import { formatCoord, formatLocation } from "../components/format";

export interface SelectedPoint {
  lat: number;
  lon: number;
  county: string | null;
  district: string | null;
  /** Road at the selected 路口, when the graph has a name for it. */
  road?: string | null;
}

/** Latitude, longitude, 縣市 區, and the road name, plus a Google Maps link at those coordinates. */
export function selectedPointLabel(point: SelectedPoint): {
  text: string;
  href: string;
  lon: number;
  lat: number;
} {
  const where = formatLocation(point.county, point.district);
  const road = point.road?.trim();
  return {
    text: road ? `${formatCoord(point.lon, point.lat)} · ${where} ${road}` : `${formatCoord(point.lon, point.lat)} · ${where}`,
    href: `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lon}`,
    lon: point.lon,
    lat: point.lat,
  };
}
