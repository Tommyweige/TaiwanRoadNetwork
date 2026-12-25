// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { FRIEND_COLORS } from "./components/friends";
import { currentColorScheme, mapThemeTokens, parseHexRgb, schemeFrontierColor, schemeRouteColor, useColorScheme, type RGB } from "./theme";

function wcagContrast(a: [number, number, number], b: [number, number, number]): number {
  const lum = (rgb: [number, number, number]) => {
    const ch = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  };
  const l1 = lum(a);
  const l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function compositeOver(fg: RGB, bg: RGB, alpha: number): RGB {
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

function rgbToLab(rgb: RGB): [number, number, number] {
  const linear = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const r = linear[0]!;
  const g = linear[1]!;
  const b = linear[2]!;
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function deltaE76(a: RGB, b: RGB): number {
  const [l1, a1, b1] = rgbToLab(a);
  const [l2, a2, b2] = rgbToLab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

const OFFICIAL_MRT_COLORS = [
  "#b57a25", // TRTC-BR 文湖線
  "#d90023", // TRTC-R 淡水信義線
  "#ef9298", // TRTC-R3 新北投支線
  "#107547", // TRTC-G 松山新店線
  "#d2de1a", // TRTC-G3 小碧潭支線
  "#f5a818", // TRTC-O 中和新蘆線
  "#0a59ae", // TRTC-BL 板南線
  "#FFDB00", // TRTC-Y 環狀線
  "#E5554F", // NTMC-V 淡海輕軌
  "#C3B091", // NTMC-K 安坑輕軌
  "#79BCE8", // NTMC-LB 三鶯線
  "#8246AF", // TYMC-A 桃園機場捷運線
  "#84BD00", // TMRT-G 臺中捷運
  "#e30964", // KRTC-R 高雄紅線
  "#ff9500", // KRTC-O 高雄橘線
  "#8fc31f", // KLRT-C 高雄輕軌
];

describe("theme", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("reads prefers-color-scheme and reacts to live media query changes", () => {
    let light = false;
    const listeners = new Set<() => void>();
    window.matchMedia = ((query: string) => ({
      get matches() {
        return query.includes("light") ? light : !light;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;

    expect(currentColorScheme()).toBe("dark");
    const { result } = renderHook(() => useColorScheme());
    expect(result.current).toBe("dark");

    act(() => {
      light = true;
      for (const fn of listeners) fn();
    });
    expect(result.current).toBe("light");

    act(() => {
      light = false;
      for (const fn of listeners) fn();
    });
    expect(result.current).toBe("dark");
  });

  it("ensures every friend route color passes 4.5:1 contrast on its label chip in both schemes", () => {
    const lightChip: [number, number, number] = [255, 255, 255];
    const darkChip: [number, number, number] = [28, 28, 30];
    const roomColors = [
      "#00E5FF", "#FF2BD6", "#A6FF00", "#FF9F1C", "#9D4EDD",
      "#FFE600", "#FF4D6D", "#3DDC97", "#4D96FF", "#FF7AC6",
    ];
    for (const hex of [...FRIEND_COLORS, ...roomColors]) {
      expect(wcagContrast(schemeRouteColor(hex, "light"), lightChip), `${hex} light`).toBeGreaterThanOrEqual(4.5);
      expect(wcagContrast(schemeRouteColor(hex, "dark"), darkChip), `${hex} dark`).toBeGreaterThanOrEqual(4.5);
      expect(schemeFrontierColor(hex, "light")).not.toEqual(schemeFrontierColor(hex, "dark"));
    }
  });

  it("separates every friend and room route color from composited MRT lines (Lab Delta E >= 25)", () => {
    const roomColors = [
      "#00E5FF", "#FF2BD6", "#A6FF00", "#FF9F1C", "#9D4EDD",
      "#FFE600", "#FF4D6D", "#3DDC97", "#4D96FF", "#FF7AC6",
    ];
    const lightCanvas = parseHexRgb("#F2F3F0");
    const darkCanvas = parseHexRgb("#0B0D12");
    for (const hex of [...FRIEND_COLORS, ...roomColors]) {
      for (const mrtHex of OFFICIAL_MRT_COLORS) {
        const mrtRgb = parseHexRgb(mrtHex);
        const lightMrt = compositeOver(mrtRgb, lightCanvas, 0.3);
        const darkMrt = compositeOver(mrtRgb, darkCanvas, 0.3);
        expect(deltaE76(schemeRouteColor(hex, "light"), lightMrt), `${hex} vs ${mrtHex} light`).toBeGreaterThanOrEqual(25);
        expect(deltaE76(schemeRouteColor(hex, "dark"), darkMrt), `${hex} vs ${mrtHex} dark`).toBeGreaterThanOrEqual(25);
      }
    }
  });

  it("provides distinct light and dark tokens for roads, chips, meeting pin, and metro labels", () => {
    const light = mapThemeTokens("light");
    const dark = mapThemeTokens("dark");
    expect(light.chipBg).not.toEqual(dark.chipBg);
    expect(light.routeCasing).toEqual([255, 255, 255, 250]);
    expect(dark.routeCasing).toEqual([10, 12, 18, 245]);
    expect(light.metroStationText).not.toBe(dark.metroStationText);
  });
});
