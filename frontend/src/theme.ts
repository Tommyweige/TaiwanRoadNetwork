import { useEffect, useState } from "react";

export type ColorScheme = "light" | "dark";
export type ThemePreference = "system" | "light" | "dark";

const LIGHT_QUERY = "(prefers-color-scheme: light)";
const THEME_STORAGE_KEY = "trn.themePreference";
const THEME_EVENT = "trn:theme-change";

function readStoredPreference(): ThemePreference {
  try {
    if (typeof localStorage === "undefined") return "system";
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === "light" || val === "dark" || val === "system") return val;
  } catch {
    // Ignore storage errors in private mode.
  }
  return "system";
}

function applyRootColorScheme(pref: ThemePreference): void {
  if (typeof document === "undefined") return;
  const resolved =
    pref === "system"
      ? typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia(LIGHT_QUERY).matches
        ? "light"
        : "dark"
      : pref;
  document.documentElement.style.colorScheme = pref === "system" ? "light dark" : pref;
  document.documentElement.dataset.theme = resolved;
}

export function getThemePreference(): ThemePreference {
  return readStoredPreference();
}

export function setThemePreference(pref: ThemePreference): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Ignore storage errors.
  }
  applyRootColorScheme(pref);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: pref }));
  }
}

export function useThemePreference(): [ThemePreference, (pref: ThemePreference) => void] {
  const [pref, setPref] = useState<ThemePreference>(() => readStoredPreference());
  useEffect(() => {
    applyRootColorScheme(pref);
  }, [pref]);
  useEffect(() => {
    const onChange = () => setPref(readStoredPreference());
    window.addEventListener(THEME_EVENT, onChange);
    return () => window.removeEventListener(THEME_EVENT, onChange);
  }, []);
  return [pref, setThemePreference];
}

/** Current effective color scheme (respects manual override, otherwise follows system). */
export function currentColorScheme(): ColorScheme {
  const pref = readStoredPreference();
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "dark";
  return window.matchMedia(LIGHT_QUERY).matches ? "light" : "dark";
}

/** Subscribes to live theme preference & prefers-color-scheme changes without reloading. */
export function useColorScheme(): ColorScheme {
  const [scheme, setScheme] = useState<ColorScheme>(currentColorScheme);
  useEffect(() => {
    const sync = () => setScheme(currentColorScheme());
    sync();
    window.addEventListener(THEME_EVENT, sync);
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return () => window.removeEventListener(THEME_EVENT, sync);
    }
    const mql = window.matchMedia(LIGHT_QUERY);
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", sync);
      return () => {
        window.removeEventListener(THEME_EVENT, sync);
        mql.removeEventListener("change", sync);
      };
    }
    mql.addListener?.(sync);
    return () => {
      window.removeEventListener(THEME_EVENT, sync);
      mql.removeListener?.(sync);
    };
  }, []);
  return scheme;
}

export type RGB = [number, number, number];
export type RGBA = [number, number, number, number];

interface SchemeColorEntry {
  light: RGB;
  dark: RGB;
}

/**
 * Per-scheme map/route/label colors keyed by canonical friend slot hex (lowercase).
 * Light entries pass >= 4.5:1 against white label chips and >= 4.08:1 on #F2F3F0 Positron canvas.
 * Dark entries pass >= 5.36:1 against #1C1C1E chips and #0B0D12 dark canvas.
 */
const FRIEND_SCHEME_RGB: Record<string, SchemeColorEntry> = {
  "#00c3d0": { light: [0, 122, 140], dark: [0, 210, 224] },     // Teal
  "#ff8d28": { light: [197, 83, 0], dark: [255, 159, 67] },     // Orange
  "#6155f5": { light: [76, 62, 208], dark: [138, 150, 255] },   // Indigo
  "#34c759": { light: [0, 137, 50], dark: [48, 209, 88] },      // Green
  "#ff2d55": { light: [217, 18, 40], dark: [255, 79, 114] },    // Pink
  "#b02fc2": { light: [176, 47, 194], dark: [224, 102, 255] },  // Purple
  "#ac7f5e": { light: [138, 95, 64], dark: [208, 158, 122] },   // Brown
  "#00c0e8": { light: [0, 126, 174], dark: [60, 211, 254] },    // Cyan
  "#00c8b3": { light: [0, 133, 117], dark: [0, 218, 195] },    // Mint
  "#0088ff": { light: [10, 111, 224], dark: [58, 165, 255] },   // Blue
  // Room palette (backend/app/rooms.py FRIEND_COLORS):
  "#00e5ff": { light: [0, 118, 145], dark: [0, 229, 255] },
  "#ff2bd6": { light: [184, 0, 148], dark: [255, 82, 222] },
  "#a6ff00": { light: [72, 128, 0], dark: [166, 255, 0] },
  "#ff9f1c": { light: [166, 90, 0], dark: [255, 169, 48] },
  "#9d4edd": { light: [128, 48, 194], dark: [186, 118, 245] },
  "#ffe600": { light: [130, 108, 0], dark: [255, 230, 0] },
  "#ff4d6d": { light: [198, 24, 58], dark: [255, 92, 122] },
  "#3ddc97": { light: [0, 132, 78], dark: [61, 220, 151] },
  "#4d96ff": { light: [18, 98, 214], dark: [102, 164, 255] },
  "#ff7ac6": { light: [176, 36, 120], dark: [255, 122, 198] },
  // Slots 10–19 (local + room):
  "#2ec4b6": { light: [12, 118, 110], dark: [46, 196, 182] },
  "#e63946": { light: [184, 24, 38], dark: [242, 92, 102] },
  "#8ac926": { light: [74, 118, 10], dark: [152, 214, 62] },
  "#f4a261": { light: [164, 82, 12], dark: [244, 162, 97] },
  "#7209b7": { light: [114, 9, 183], dark: [176, 98, 232] },
  "#4cc9f0": { light: [0, 112, 152], dark: [76, 201, 240] },
  "#f9c74f": { light: [134, 92, 0], dark: [249, 199, 79] },
  "#52b788": { light: [20, 118, 74], dark: [82, 183, 136] },
  "#577590": { light: [60, 88, 114], dark: [130, 164, 194] },
  "#e76f51": { light: [170, 54, 26], dark: [236, 124, 94] },
  "#f72585": { light: [186, 16, 96], dark: [247, 82, 160] },
  "#b5e48c": { light: [70, 118, 32], dark: [181, 228, 140] },
  "#ff7b00": { light: [174, 78, 0], dark: [255, 142, 48] },
  "#90be6d": { light: [64, 116, 36], dark: [144, 190, 109] },
};

export function parseHexRgb(hex: string): RGB {
  const clean = hex.trim().replace(/^#/, "");
  const n = Number.parseInt(clean.slice(0, 6), 16);
  if (!Number.isFinite(n) || clean.length < 6) return [10, 111, 224];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function darken(rgb: RGB, amount: number): RGB {
  const factor = 1 - amount;
  return [Math.round(rgb[0] * factor), Math.round(rgb[1] * factor), Math.round(rgb[2] * factor)];
}

function lightenRgb(rgb: RGB, amount: number): RGB {
  return [
    Math.round(rgb[0] + (255 - rgb[0]) * amount),
    Math.round(rgb[1] + (255 - rgb[1]) * amount),
    Math.round(rgb[2] + (255 - rgb[2]) * amount),
  ];
}

/** High-contrast RGB for route lines, exploration trees, and route label text in `scheme`. */
export function schemeRouteColor(hex: string, scheme: ColorScheme): RGB {
  const key = hex.trim().toLowerCase();
  const entry = FRIEND_SCHEME_RGB[key];
  if (entry) return entry[scheme];
  const raw = parseHexRgb(hex);
  if (scheme === "dark") return raw;
  // For custom/test hexes in light mode, darken slightly if bright so it reads on Positron.
  const lum = (0.2126 * raw[0] + 0.7152 * raw[1] + 0.0722 * raw[2]) / 255;
  return lum > 0.35 ? darken(raw, 0.35) : raw;
}

/** Frontier dot RGB: bright glowing core on dark, deep saturated dot on light. */
export function schemeFrontierColor(hex: string, scheme: ColorScheme): RGB {
  const base = schemeRouteColor(hex, scheme);
  return scheme === "dark" ? lightenRgb(base, 0.45) : darken(base, 0.15);
}

export interface MapThemeTokens {
  roadsRgb: RGB;
  roadsAlpha: number;
  routeCasing: RGBA;
  chipBg: RGBA;
  meetingLabelText: RGBA;
  meetingFill: RGBA;
  meetingStroke: RGBA;
  meetingGlow: RGBA;
  meetingGlyph: RGBA;
  metroStationText: string;
  metroStationHalo: string;
}

const LIGHT_MAP_TOKENS: MapThemeTokens = {
  roadsRgb: [71, 85, 105],
  roadsAlpha: 60,
  routeCasing: [255, 255, 255, 250],
  chipBg: [255, 255, 255, 242],
  meetingLabelText: [17, 19, 24, 255],
  meetingFill: [255, 204, 0, 255],
  meetingStroke: [255, 255, 255, 255],
  meetingGlow: [0, 0, 0, 46],
  meetingGlyph: [17, 19, 24, 255],
  metroStationText: "#1c1c1e",
  metroStationHalo: "#ffffff",
};

const DARK_MAP_TOKENS: MapThemeTokens = {
  roadsRgb: [90, 110, 140],
  roadsAlpha: 40,
  routeCasing: [10, 12, 18, 245],
  chipBg: [28, 28, 30, 235],
  meetingLabelText: [255, 255, 255, 255],
  meetingFill: [255, 214, 0, 255],
  meetingStroke: [255, 255, 255, 255],
  meetingGlow: [0, 0, 0, 90],
  meetingGlyph: [17, 19, 24, 255],
  metroStationText: "#f4f6fb",
  metroStationHalo: "#0c0e14",
};

export function mapThemeTokens(scheme: ColorScheme): MapThemeTokens {
  return scheme === "light" ? LIGHT_MAP_TOKENS : DARK_MAP_TOKENS;
}
