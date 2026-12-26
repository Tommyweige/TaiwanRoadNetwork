import { describe, expect, it } from "vitest";
import { FRIEND_COLORS } from "../components/friends";
import {
  MULTI_TOUCH_COOLDOWN_MS,
  SPREAD_PX,
  avatarInitial,
  avatarLabels,
  isMultiTouchSuppressed,
  markerTextColor,
  markerTitle,
  spreadOffsets,
} from "./friendMarkers";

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

  it("disambiguates colliding initials with two characters", () => {
    const labels = avatarLabels([
      { id: "1", slot: 0, name: "小安", color: "#00E5FF", lng: 121.5, lat: 25 },
      { id: "2", slot: 1, name: "小美", color: "#FF2BD6", lng: 121.6, lat: 25.1 },
      { id: "3", slot: 2, name: "阿豪", color: "#A6FF00", lng: 121.55, lat: 25.05 },
    ]);
    expect(labels.get("1")).toBe("小安");
    expect(labels.get("2")).toBe("小美");
    expect(labels.get("3")).toBe("阿");
  });

  it("keeps 101 intact and trims leading separators when shared prefixes collide", () => {
    const labels = avatarLabels([
      { id: "1", slot: 0, name: "臺北車站", color: "#00C3D0", lng: 121.517, lat: 25.047 },
      { id: "2", slot: 1, name: "臺北101/世貿站", color: "#6155F5", lng: 121.563, lat: 25.033 },
    ]);
    expect(labels.get("1")).toBe("車站");
    expect(labels.get("2")).toBe("101");

    const sepLabels = avatarLabels([
      { id: "1", slot: 0, name: "中山/雙連", color: "#00C3D0", lng: 121.52, lat: 25.05 },
      { id: "2", slot: 1, name: "中山-ABCD", color: "#6155F5", lng: 121.52, lat: 25.06 },
    ]);
    expect(sepLabels.get("1")).toBe("雙連");
    expect(sepLabels.get("2")).toBe("ABC");
  });
});

describe("markerTextColor", () => {
  it("uses dark text and no shadow on the light marker colour", () => {
    expect(markerTextColor("#F1F3F5")).toEqual({ color: "#111318", shadow: "none" });
  });

  it("uses white text on dark friend colours", () => {
    expect(markerTextColor("#6155F5")).toEqual({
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

describe("isMultiTouchSuppressed", () => {
  it("suppresses marker drags during 2+ touches and within the release cooldown", () => {
    expect(isMultiTouchSuppressed(0, -1, 1000)).toBe(false);
    expect(isMultiTouchSuppressed(1, -1, 1000)).toBe(false);
    expect(isMultiTouchSuppressed(2, -1, 1000)).toBe(true);
    expect(isMultiTouchSuppressed(3, 900, 1000)).toBe(true);
    // Right after lifting one finger, still suppressed during cooldown.
    expect(isMultiTouchSuppressed(1, 1000, 1000 + MULTI_TOUCH_COOLDOWN_MS - 1)).toBe(true);
    // Once cooldown expires with < 2 touches, single-finger dragging works again.
    expect(isMultiTouchSuppressed(1, 1000, 1000 + MULTI_TOUCH_COOLDOWN_MS)).toBe(false);
    expect(isMultiTouchSuppressed(0, 1000, 1000 + MULTI_TOUCH_COOLDOWN_MS)).toBe(false);
  });
});

describe("spreadOffsets", () => {
  const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  it("leaves markers that are already apart where they are", () => {
    const out = spreadOffsets([
      { id: "a", x: 100, y: 100 },
      { id: "b", x: 200, y: 100 },
    ]);
    expect(out.size).toBe(0);
  });

  it("fans out pins on the same spot about 48px apart, own pin on top", () => {
    const out = spreadOffsets(
      [
        { id: "a", x: 100, y: 100 },
        { id: "b", x: 100, y: 100 },
        { id: "me", x: 101, y: 100 },
      ],
      "me",
    );
    expect(out.size).toBe(3);
    const [me, a, b] = [out.get("me")!, out.get("a")!, out.get("b")!];
    expect(me[0]).toBe(0);
    expect(me[1]).toBeLessThan(0);
    for (const [p, q] of [[me, a], [a, b], [b, me]] as const) {
      expect(dist(p, q)).toBeGreaterThanOrEqual(SPREAD_PX - 1);
      expect(dist(p, q)).toBeLessThanOrEqual(SPREAD_PX + 1);
    }
  });

  it("puts two pins on one spot 48px apart", () => {
    const out = spreadOffsets([
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 0, y: 0 },
    ]);
    expect(dist(out.get("a")!, out.get("b")!)).toBe(SPREAD_PX);
  });
});
