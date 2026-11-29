import { describe, expect, it } from "vitest";
import { FRIEND_COLORS } from "../components/friends";
import { avatarInitial, markerTextColor, markerTitle } from "./friendMarkers";

const DARK_TEXT = "#111318";
const WHITE_TEXT = "#ffffff";

/** WCAG 2 contrast ratio for a `#rrggbb` pair. */
function wcagContrast(background: string, text: string): number {
  const linear = (pair: string): number => {
    const channel = Number.parseInt(pair, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (hex: string): number =>
    0.2126 * linear(hex.slice(1, 3)) + 0.7152 * linear(hex.slice(3, 5)) + 0.0722 * linear(hex.slice(5, 7));
  const fill = luminance(background);
  const glyph = luminance(text);
  const lighter = Math.max(fill, glyph);
  const darker = Math.min(fill, glyph);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("markerTitle", () => {
  it("says the marker can be dragged when there is no warning", () => {
    expect(markerTitle("小明")).toBe("小明（可拖曳）");
  });

  it("puts the reason after the name when there is a warning", () => {
    expect(markerTitle("小明", "離道路太遠")).toBe("小明：離道路太遠");
  });

  it("says only the owner can move a locked pin", () => {
    expect(markerTitle("小華", undefined, true)).toBe("小華（只有本人能移動）");
  });
});

describe("avatarInitial", () => {
  it("uses the suffix of a default 朋友 name, not the shared 朋", () => {
    expect(avatarInitial("朋友A")).toBe("A");
    expect(avatarInitial("朋友B")).toBe("B");
  });

  it("uses the first character of a custom name", () => {
    expect(avatarInitial("小明")).toBe("小");
  });

  it("falls back to ? when the name is blank", () => {
    expect(avatarInitial("   ")).toBe("?");
  });
});

describe("markerTextColor", () => {
  it("uses dark text and no shadow on the light marker colour", () => {
    expect(markerTextColor("#F1F3F5")).toEqual({ color: "#111318", shadow: "none" });
  });

  it("uses white text on dark friend colours", () => {
    expect(markerTextColor("#9D4EDD")).toEqual({
      color: "#ffffff",
      shadow: "0 1px 2px rgba(0, 0, 0, 0.55)",
    });
  });

  it("keeps text contrast at or above 4.5:1 for every friend colour and the light marker", () => {
    for (const background of [...FRIEND_COLORS, "#F1F3F5"]) {
      const chosen = markerTextColor(background).color;
      const ratio = wcagContrast(background, chosen);
      const best = Math.max(wcagContrast(background, DARK_TEXT), wcagContrast(background, WHITE_TEXT));
      if (best < 4.5) {
        expect(ratio, background).toBeCloseTo(best);
      } else {
        expect(ratio, background).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
