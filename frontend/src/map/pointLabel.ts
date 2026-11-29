import { formatLocation } from "../components/format";

export interface SelectedPoint {
  lat: number;
  lon: number;
  county: string | null;
  district: string | null;
  /** Road at the selected 路口, when the graph has a name for it. */
  road?: string | null;
  /** Shop name when the pin sits on a real shop. */
  name?: string | null;
}

/** 縣市, 區, and the road name. The link still opens Google Maps at the coordinates. */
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
    href: `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lon}`,
    lon: point.lon,
    lat: point.lat,
  };
}
