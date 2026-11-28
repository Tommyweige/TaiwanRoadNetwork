import type { SheetSize } from "../components/sheet";
import type { FitPadding } from "../map/MapView";
import type { AppleVariant } from "./variants";

/** Padding so a fitted run stays clear of that variant's chrome. */
export function appleFitPadding(variant: AppleVariant, isPhone: boolean, sheet: SheetSize): FitPadding {
  if (variant === "a") {
    if (!isPhone) return { top: 48, bottom: 48, left: 400, right: 72 };
    const bottom = sheet === "collapsed" ? 100 : Math.round(window.innerHeight * 0.45) + 16;
    return { top: 72, bottom, left: 56, right: 72 };
  }
  if (variant === "b") {
    if (!isPhone) return { top: 96, bottom: 48, left: 48, right: 392 };
    return { top: 96, bottom: Math.round(window.innerHeight * 0.42), left: 24, right: 72 };
  }
  if (!isPhone) return { top: 48, bottom: 48, left: 24, right: 72 };
  return { top: 64, bottom: 16, left: 16, right: 64 };
}
