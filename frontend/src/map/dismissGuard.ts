/** A tap that closes a popover or menu over the map must not also place a point on it. */
const GUARD_MS = 500;
let dismissedAt = -Infinity;

/** Call when an outside tap closes a menu or popover. */
export function markDismissTap(now = performance.now()): void {
  dismissedAt = now;
}

/** True when the map click is the same tap that just closed a menu or popover. */
export function isDismissTap(now = performance.now()): boolean {
  return now - dismissedAt < GUARD_MS;
}
