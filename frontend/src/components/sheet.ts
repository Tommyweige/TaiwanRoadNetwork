export type SheetSize = "collapsed" | "half" | "expanded";

export type SheetAction =
  | { type: "tap" } // collapsed→half→expanded→collapsed
  | { type: "drag"; dy: number } // drag end; total dy in px (positive = down)
  | { type: "resultShown" } // settle at half so the result stays visible
  | { type: "set"; size: SheetSize };

/** A drag must move strictly more than this many px to change size. */
export const DRAG_THRESHOLD_PX = 40;

const ORDER: readonly SheetSize[] = ["collapsed", "half", "expanded"];

function step(size: SheetSize, delta: number): SheetSize {
  const i = ORDER.indexOf(size) + delta;
  return ORDER[Math.max(0, Math.min(ORDER.length - 1, i))] ?? size;
}

export function sheetReducer(size: SheetSize, action: SheetAction): SheetSize {
  switch (action.type) {
    case "tap":
      return ORDER[(ORDER.indexOf(size) + 1) % ORDER.length] ?? size;
    case "drag":
      if (action.dy > DRAG_THRESHOLD_PX) return step(size, -1);
      if (action.dy < -DRAG_THRESHOLD_PX) return step(size, 1);
      return size;
    case "resultShown":
      return "half";
    case "set":
      return action.size;
  }
}
