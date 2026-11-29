import { formatCoord, formatLocation } from "../components/format";

export interface SelectedPoint {
  lat: number;
  lon: number;
  county: string | null;
  district: string | null;
}

/** Coordinates and 縣市/區 for the selected point, plus a Google Maps link at those coordinates. */
export function selectedPointLabel(point: SelectedPoint): {
  text: string;
  href: string;
  lon: number;
  lat: number;
} {
  return {
    text: `${formatCoord(point.lon, point.lat)} · ${formatLocation(point.county, point.district)}`,
    href: `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lon}`,
    lon: point.lon,
    lat: point.lat,
  };
}
