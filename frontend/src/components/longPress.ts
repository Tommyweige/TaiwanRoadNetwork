export const LONG_PRESS_MS = 480;
export const LONG_PRESS_MOVE_PX = 8;

export interface LongPressPosition {
  x: number;
  y: number;
}

export interface LongPressTimerClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LongPressTouchEvent {
  touches: ArrayLike<{ clientX: number; clientY: number }>;
  target: EventTarget | null;
}

export interface LongPressOptions {
  /** Called once a single finger remains within `movePx` for `delayMs`. */
  onLongPress: (pos: LongPressPosition, target: EventTarget | null) => void;
  /** Optional guard run on `touchstart`; returning false skips arming the timer. */
  shouldStart?: (event: LongPressTouchEvent) => boolean;
  /** Optional guard run on `touchmove`; returning false cancels the timer. */
  shouldContinue?: (event: LongPressTouchEvent) => boolean;
  /** Optional guard run right before invoking `onLongPress`. */
  shouldFire?: () => boolean;
  delayMs?: number;
  movePx?: number;
  clock?: LongPressTimerClock;
}

export interface LongPressBinding {
  cancel(): void;
  dispose(): void;
}

const defaultClock: LongPressTimerClock = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

/**
 * Attach passive touch long-press listeners (default 480 ms / 8 px) to an element.
 * Returns handles to cancel an active press or remove all listeners on cleanup.
 */
export function bindLongPress(element: EventTarget, options: LongPressOptions): LongPressBinding {
  const delayMs = options.delayMs ?? LONG_PRESS_MS;
  const movePx = options.movePx ?? LONG_PRESS_MOVE_PX;
  const clock = options.clock ?? defaultClock;

  let timer: unknown = null;
  let startX = 0;
  let startY = 0;

  const cancel = () => {
    if (timer !== null) {
      clock.clearTimeout(timer);
      timer = null;
    }
  };

  const onTouchStart = (event: Event) => {
    const touchEvent = event as unknown as LongPressTouchEvent;
    if (touchEvent.touches.length !== 1) {
      cancel();
      return;
    }
    if (options.shouldStart && !options.shouldStart(touchEvent)) return;
    const touch = touchEvent.touches[0];
    if (!touch) return;
    cancel();
    startX = touch.clientX;
    startY = touch.clientY;
    const target = touchEvent.target;
    timer = clock.setTimeout(() => {
      timer = null;
      if (options.shouldFire && !options.shouldFire()) return;
      options.onLongPress({ x: startX, y: startY }, target);
    }, delayMs);
  };

  const onTouchMove = (event: Event) => {
    const touchEvent = event as unknown as LongPressTouchEvent;
    if (options.shouldContinue && !options.shouldContinue(touchEvent)) {
      cancel();
      return;
    }
    if (timer === null) return;
    if (touchEvent.touches.length !== 1) {
      cancel();
      return;
    }
    const touch = touchEvent.touches[0];
    if (!touch) return;
    if (Math.hypot(touch.clientX - startX, touch.clientY - startY) > movePx) {
      cancel();
    }
  };

  element.addEventListener("touchstart", onTouchStart, { passive: true });
  element.addEventListener("touchmove", onTouchMove, { passive: true });
  element.addEventListener("touchend", cancel, { passive: true });
  element.addEventListener("touchcancel", cancel, { passive: true });

  const dispose = () => {
    cancel();
    element.removeEventListener("touchstart", onTouchStart);
    element.removeEventListener("touchmove", onTouchMove);
    element.removeEventListener("touchend", cancel);
    element.removeEventListener("touchcancel", cancel);
  };

  return { cancel, dispose };
}
