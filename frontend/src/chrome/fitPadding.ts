import type { SheetSize } from "../components/sheet";
import type { FitPadding } from "../map/MapView";

/** Search capsule clearance, and the expanded card stops under it. */
const PHONE_TOP_PX = 96;
/** The card sits this far above the bottom of the screen (tab bar, its inset, and the gap). */
const PHONE_TAB_BAR_PX = 88;
/** So a fitted point does not sit flush on the card. */
const PHONE_FIT_GAP_PX = 16;
const PHONE_CARD_COLLAPSED_PX = 96;

/** Height of the phone card for one detent. Expanded fills from the tab bar up to the search capsule. */
function phoneCardHeight(sheet: SheetSize, viewportHeight: number): number {
  if (sheet === "collapsed") return PHONE_CARD_COLLAPSED_PX;
  if (sheet === "half") return Math.round(viewportHeight * 0.42);
  return Math.max(0, viewportHeight - PHONE_TOP_PX - PHONE_TAB_BAR_PX);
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
  if (!isPhone) return { top: 96, bottom: 48, left: 48, right: inspectorOpen ? 392 : 48 };
  return {
    top: PHONE_TOP_PX,
    bottom: phoneCardHeight(sheet, viewportHeight) + PHONE_TAB_BAR_PX + PHONE_FIT_GAP_PX,
    left: 24,
    right: 24,
  };
}
