import type { SheetSize } from "../components/sheet";
import type { FitPadding } from "../map/MapView";

/** Search capsule clearance. The card's top edge stays below this, so the search field stays clear. */
const PHONE_TOP_PX = 100;
const DESKTOP_TOP_PX = 140;
const DESKTOP_BOTTOM_PX = 60;
const DESKTOP_SIDE_PX = 60;
const DESKTOP_INSPECTOR_PX = 360;
/** The card sits this far above the bottom of the screen (tab bar, its inset, and the gap). */
const PHONE_TAB_BAR_PX = 88;
/** So a fitted point does not sit flush on the card. */
const PHONE_FIT_GAP_PX = 16;
const PHONE_CARD_COLLAPSED_PX = 96;
/** Resting height after a result. */
const PHONE_HALF_RATIO = 0.42;
/** Tall detent. Half the screen, so a band of map stays between the search capsule and the sheet. */
const PHONE_EXPANDED_RATIO = 0.5;

/** Tallest the card may grow without covering the search capsule. */
function phoneCardLimit(viewportHeight: number): number {
  return Math.max(0, viewportHeight - PHONE_TOP_PX - PHONE_TAB_BAR_PX);
}

/** Height of the phone card for one detent. Expanded is half the screen and never reaches the search capsule. */
function phoneCardHeight(sheet: SheetSize, viewportHeight: number): number {
  const limit = phoneCardLimit(viewportHeight);
  if (sheet === "collapsed") return PHONE_CARD_COLLAPSED_PX;
  if (sheet === "half") return Math.min(Math.round(viewportHeight * PHONE_HALF_RATIO), limit);
  return Math.min(Math.round(viewportHeight * PHONE_EXPANDED_RATIO), limit);
}

/**
 * Padding so a fitted run stays clear of the chrome.
 * Desktop clears the top toolbar and, while it is open, the right inspector.
 * A collapsed inspector adds no control on the map, so the right side matches the left.
 * Phone clears the search capsule, the card at its current height, and the tab bar.
 * Map controls live in the … menu, so the right edge matches the left.
 */
export function fitPadding(
  isPhone: boolean,
  sheet: SheetSize,
  viewportHeight: number,
  inspectorOpen = true,
): FitPadding {
  if (!isPhone) {
    return {
      top: DESKTOP_TOP_PX,
      bottom: DESKTOP_BOTTOM_PX,
      left: DESKTOP_SIDE_PX,
      right: inspectorOpen ? DESKTOP_INSPECTOR_PX : DESKTOP_SIDE_PX,
    };
  }
  return {
    top: PHONE_TOP_PX,
    bottom: phoneCardHeight(sheet, viewportHeight) + PHONE_TAB_BAR_PX + PHONE_FIT_GAP_PX,
    left: 24,
    right: 24,
  };
}
