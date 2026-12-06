import type { ColorScheme } from "../theme";

export const TAIWAN_CENTER: [number, number] = [120.95, 23.7];
export const TAIWAN_ZOOM = 7;

/** OpenFreeMap vector styles per scheme (free, no key). Attribution comes from their TileJSON. */
export const BASE_STYLE_URLS: Record<ColorScheme, string> = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};

export const BASE_STYLE_URL = BASE_STYLE_URLS.dark;

export function baseStyleUrl(scheme: ColorScheme): string {
  return BASE_STYLE_URLS[scheme];
}
