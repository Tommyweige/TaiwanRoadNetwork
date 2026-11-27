export function formatKm(m: number): string {
  return `${(m / 1000).toFixed(2)} 公里`;
}

export function formatMeters(m: number): string {
  return `${Math.round(m)} 公尺`;
}

export function formatLocation(county: string | null, district: string | null): string {
  if (!county) return "無法判斷縣市";
  return district ? `${county} ${district}` : county;
}

export function formatCoord(lon: number, lat: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

export function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} 秒` : `${ms.toFixed(1)} 毫秒`;
}

export const MIN_DURATION_S = 1;
export const MAX_DURATION_S = 120;

/** The 「動畫總長（秒）」 input as seconds, or null when empty / out of range. */
export function parseDurationSeconds(text: string): number | null {
  if (text.trim() === "") return null;
  const s = Number(text);
  return Number.isFinite(s) && s >= MIN_DURATION_S && s <= MAX_DURATION_S ? s : null;
}

/** "#RRGGBB" mixed toward white by `amount` (0..1), as an RGB triple. */
export function lighten(hex: string, amount: number): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return [mix((n >> 16) & 255), mix((n >> 8) & 255), mix(n & 255)];
}
