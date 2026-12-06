import type { SheetSize } from "../components/sheet";
import type { FitPadding } from "../map/MapView";

/** Search capsule clearance (8px inset + 56px capsule + a gap). */
const PHONE_TOP_PX = 84;
/** The 到指定地點 capsule has a second row (放到 目的地 ⇆) under the field. */
const PHONE_TOP_TWO_ROW_PX = 134;
const DESKTOP_TOP_PX = 140;
const DESKTOP_BOTTOM_PX = 60;
const DESKTOP_SIDE_PX = 60;
/** The open inspector covers 12px inset + 352px card; a pin (and its label) needs the side margin past that. */
const DESKTOP_INSPECTOR_PX = 12 + 352 + DESKTOP_SIDE_PX;
/** The sheet's inset from the bottom edge. */
const PHONE_SHEET_INSET_PX = 8;
/** So a fitted point does not sit flush on the card. */
const PHONE_FIT_GAP_PX = 16;
/** Collapsed sheet: grabber, mode switch, one status line and the main button (measured at 390px). */
const PHONE_CARD_COLLAPSED_PX = 208;
/** In a room the collapsed sheet also carries the room badge row (measured at 390px). */
const PHONE_ROOM_BADGE_PX = 50;
/** Resting height after a result. Matches chrome.css. */
const PHONE_HALF_RATIO = 0.46;
/** Tall detent. A band of map stays between the search capsule and the sheet. Matches chrome.css. */
const PHONE_EXPANDED_RATIO = 0.62;

/** Tallest the card may grow without covering the search capsule. */
function phoneCardLimit(viewportHeight: number): number {
  return Math.max(0, viewportHeight - PHONE_TOP_PX - PHONE_SHEET_INSET_PX);
}

/** Height of the phone card for one detent. Expanded is half the screen and never reaches the search capsule. */
function phoneCardHeight(sheet: SheetSize, viewportHeight: number, inRoom: boolean): number {
  const limit = phoneCardLimit(viewportHeight);
  if (sheet === "collapsed") return PHONE_CARD_COLLAPSED_PX + (inRoom ? PHONE_ROOM_BADGE_PX : 0);
  if (sheet === "half") return Math.min(Math.round(viewportHeight * PHONE_HALF_RATIO), limit);
  return Math.min(Math.round(viewportHeight * PHONE_EXPANDED_RATIO), limit);
}

/**
 * Padding so a fitted run stays clear of the chrome.
 * Desktop clears the top toolbar and, while it is open, the right inspector.
 * A collapsed inspector adds no control on the map, so the right side matches the left.
 * Phone clears the search capsule and the sheet at its current height.
 * Map controls live in the … menu, so the right edge matches the left.
 */
export function fitPadding(
  isPhone: boolean,
  sheet: SheetSize,
  viewportHeight: number,
  inspectorOpen = true,
  twoRowCapsule = false,
  inRoom = false,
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
    top: twoRowCapsule ? PHONE_TOP_TWO_ROW_PX : PHONE_TOP_PX,
    bottom: phoneCardHeight(sheet, viewportHeight, inRoom) + PHONE_SHEET_INSET_PX + PHONE_FIT_GAP_PX,
    left: 24,
    right: 24,
  };
}
