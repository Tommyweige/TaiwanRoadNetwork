/** A rectangle in viewport pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Viewport {
  width: number;
  height: number;
}

const GAP = 8;
const MARGIN = 8;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Places a small note beside the control the user asked about.
 * A control that already covers most of the screen (the map) gets an inset
 * note, so the middle of the map stays visible.
 */
export function placeNote(
  anchor: Box,
  note: { width: number; height: number },
  viewport: Viewport,
): { top: number; left: number } {
  const coversScreen = anchor.width > viewport.width * 0.55 && anchor.height > viewport.height * 0.45;
  if (coversScreen) {
    return {
      top: clamp(anchor.top + 88, MARGIN, viewport.height - note.height - MARGIN),
      left: clamp(anchor.left + 16, MARGIN, viewport.width - note.width - MARGIN),
    };
  }

  const below = anchor.top + anchor.height + GAP;
  const above = anchor.top - GAP - note.height;
  const fitsBelow = below + note.height <= viewport.height - MARGIN;
  const fitsAbove = above >= MARGIN;
  const top = fitsBelow || !fitsAbove ? below : above;

  let left = anchor.left;
  if (left + note.width > viewport.width - MARGIN) left = anchor.left + anchor.width - note.width;
  return {
    top: clamp(top, MARGIN, viewport.height - note.height - MARGIN),
    left: clamp(left, MARGIN, viewport.width - note.width - MARGIN),
  };
}
