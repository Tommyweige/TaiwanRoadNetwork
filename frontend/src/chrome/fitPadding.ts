import type { SheetSize } from "../components/sheet";
import type { FitPadding } from "../map/MapView";

/**
 * Padding so a fitted run stays clear of the chrome.
 * Desktop clears the top toolbar and the right inspector.
 * Phone keeps the current sheet clearance (collapsed bar, otherwise 45% of the viewport).
 */
export function fitPadding(isPhone: boolean, sheet: SheetSize, viewportHeight: number): FitPadding {
  if (!isPhone) return { top: 96, bottom: 48, left: 48, right: 392 };
  const bottom = sheet === "collapsed" ? 100 : Math.round(viewportHeight * 0.45) + 16;
  return { top: 72, bottom, left: 56, right: 56 };
}
