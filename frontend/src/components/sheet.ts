export type SheetSize = "collapsed" | "half" | "expanded";

export type SheetAction =
  | { type: "tap" } // expanded collapses; anything else expands
  | { type: "drag"; dy: number } // same toggle as a tap; dy is the drag in px
  | { type: "resultShown" } // settle at half so the result stays visible
  | { type: "set"; size: SheetSize };

/** The handle toggles the tall detent and the short strip. The tall detent is not full screen. Half is only the resting size after a result. */
function toggled(size: SheetSize): SheetSize {
  return size === "expanded" ? "collapsed" : "expanded";
}

export function sheetReducer(size: SheetSize, action: SheetAction): SheetSize {
  switch (action.type) {
    case "tap":
    case "drag":
      return toggled(size);
    case "resultShown":
      return "half";
    case "set":
      return action.size;
  }
}
