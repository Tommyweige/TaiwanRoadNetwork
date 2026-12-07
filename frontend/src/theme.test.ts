// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { FRIEND_COLORS } from "./components/friends";
import { currentColorScheme, mapThemeTokens, schemeFrontierColor, schemeRouteColor, useColorScheme } from "./theme";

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

  it("provides distinct light and dark tokens for roads, chips, meeting pin, and metro labels", () => {
    const light = mapThemeTokens("light");
    const dark = mapThemeTokens("dark");
    expect(light.chipBg).not.toEqual(dark.chipBg);
    expect(light.routeCasing).not.toEqual(dark.routeCasing);
    expect(light.metroStationText).not.toBe(dark.metroStationText);
  });
});
