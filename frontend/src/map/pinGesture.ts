/** Keep marker drags suppressed briefly after lifting a second finger so a pinch release cannot nudge a pin. */
export const MULTI_TOUCH_COOLDOWN_MS = 250;

/**
 * Delay the first `onMove` on a touch drag briefly so a staggered two-finger pinch
 * (second finger landing within ~100 ms) never marks a solved result stale or triggers
 * a redundant `/api/snap/check` or WebSocket broadcast.
 */
export const TOUCH_DRAG_COMMIT_MS = 100;

export type LngLatTuple = [number, number];

export type TimerHandle = unknown;

export interface GestureClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

export const defaultGestureClock: GestureClock = {
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

export function isMultiTouchSuppressed(
  activeTouches: number,
  lastMultiTouchEndMs: number,
  nowMs: number,
): boolean {
  return activeTouches >= 2 || (lastMultiTouchEndMs >= 0 && nowMs - lastMultiTouchEndMs < MULTI_TOUCH_COOLDOWN_MS);
}

export interface PinGestureCallbacks {
  /** Snap a marker back to its resting home coordinate and optionally clear dragging styling. */
  onRevertVisual(id: string, home: LngLatTuple, options: { clearDragging: boolean }): void;
  /** Emit a committed or reverted coordinate change. */
  onMove(id: string, lng: number, lat: number): void;
  /** Disable dragging on all markers during multi-touch pinch/pan. */
  onDisableAllDragging(): void;
  /** Restore dragging on unlocked markers once multi-touch cooldown finishes. */
  onRestoreAllDragging(): void;
  /** Disable dragging on a single marker when multi-touch hits it directly. */
  onDisableMarkerDragging(id: string): void;
  /** Cancel any caller-owned long-press timers when a second finger lands. */
  onCancelPresses(): void;
  /** Re-fan overlapping markers after a drag ends or reverts. */
  onSpread(): void;
}

interface PendingCommit {
  timer: TimerHandle | null;
  position: LngLatTuple | null;
}

export type DragEndOutcome = "reverted" | "refused" | "placed";

/**
 * Clock-injectable state machine owning marker drag tracking, multi-touch pinch latch,
 * 100 ms touch-drag commit defer, and the single revert transition.
 */
export class PinGestureStateMachine {
  private readonly dragging = new Set<string>();
  private readonly movedDrags = new Set<string>();
  private readonly abortedDrags = new Set<string>();
  private readonly dragHomes = new Map<string, LngLatTuple>();
  private readonly restPositions = new Map<string, LngLatTuple>();
  private readonly committedTouchDrags = new Set<string>();
  private readonly pendingCommits = new Map<string, PendingCommit>();
  private cooldownTimer: TimerHandle | null = null;
  private activeTouches = 0;
  private lastInputWasTouch = false;
  private gestureHadMultiTouch = false;
  private lastMultiTouchEndMs = -1;

  constructor(
    private readonly callbacks: PinGestureCallbacks,
    private readonly clock: GestureClock = defaultGestureClock,
  ) {}

  isSuppressed(): boolean {
    return (
      this.gestureHadMultiTouch ||
      isMultiTouchSuppressed(this.activeTouches, this.lastMultiTouchEndMs, this.clock.now())
    );
  }

  isDragging(id: string): boolean {
    return this.dragging.has(id);
  }

  hasActiveDrags(): boolean {
    return this.dragging.size > 0;
  }

  isAborted(id: string): boolean {
    return this.abortedDrags.has(id);
  }

  recordMouseDown(): void {
    this.lastInputWasTouch = false;
  }

  setRestPosition(id: string, position: LngLatTuple): void {
    if (!this.dragging.has(id) && !this.abortedDrags.has(id) && !this.isSuppressed()) {
      this.restPositions.set(id, [position[0], position[1]]);
    }
  }

  handleContainerTouchStart(touchCount: number): void {
    this.lastInputWasTouch = true;
    const prev = this.activeTouches;
    this.activeTouches = touchCount;
    if (prev === 0 && this.activeTouches === 1) {
      this.gestureHadMultiTouch = false;
      this.abortedDrags.clear();
      if (!isMultiTouchSuppressed(this.activeTouches, this.lastMultiTouchEndMs, this.clock.now())) {
        this.callbacks.onRestoreAllDragging();
      }
    }
    if (this.activeTouches >= 2) {
      this.gestureHadMultiTouch = true;
      this.clearCooldownTimer();
      this.cancelAllPendingCommits();
      this.callbacks.onCancelPresses();
      this.lastMultiTouchEndMs = this.clock.now();
      for (const id of [...this.dragging]) {
        this.revertPin(id, { clearTracking: false, markAborted: true });
      }
      this.callbacks.onDisableAllDragging();
    } else if (prev >= 2 && this.activeTouches < 2) {
      this.lastMultiTouchEndMs = this.clock.now();
    }
  }

  handleContainerTouchEnd(touchCount: number): void {
    const prev = this.activeTouches;
    this.activeTouches = touchCount;
    if (prev >= 2 && this.activeTouches < 2) {
      this.lastMultiTouchEndMs = this.clock.now();
    }
    if (this.activeTouches === 0 && this.gestureHadMultiTouch) {
      this.lastMultiTouchEndMs = this.clock.now();
      for (const id of this.abortedDrags) {
        this.revertPin(id, { clearTracking: true, markAborted: false });
      }
      this.callbacks.onSpread();
      this.clearCooldownTimer();
      this.cooldownTimer = this.clock.setTimeout(() => {
        this.cooldownTimer = null;
        if (this.activeTouches === 0) {
          this.gestureHadMultiTouch = false;
          if (!isMultiTouchSuppressed(this.activeTouches, this.lastMultiTouchEndMs, this.clock.now())) {
            this.abortedDrags.clear();
            this.callbacks.onRestoreAllDragging();
          }
        }
      }, MULTI_TOUCH_COOLDOWN_MS);
    }
  }

  handleMarkerTouchStart(id: string, touchCount: number): boolean {
    if (touchCount >= 2 || this.isSuppressed()) {
      this.cancelPendingCommit(id);
      this.abortedDrags.add(id);
      this.callbacks.onDisableMarkerDragging(id);
      return true;
    }
    return false;
  }

  handleMarkerTouchMove(id: string, touchCount: number): boolean {
    if (touchCount >= 2 || this.isSuppressed()) {
      this.cancelPendingCommit(id);
      this.abortedDrags.add(id);
      return true;
    }
    return false;
  }

  handleDragStart(
    id: string,
    current: LngLatTuple,
    resolvePicked: () => LngLatTuple,
  ): { started: boolean; home: LngLatTuple } {
    this.cancelPendingCommit(id);
    const resting = this.restPositions.get(id);
    if (this.isSuppressed()) {
      this.abortedDrags.add(id);
      const home: LngLatTuple = resting ? [resting[0], resting[1]] : [current[0], current[1]];
      this.dragHomes.set(id, home);
      this.committedTouchDrags.delete(id);
      return { started: false, home };
    }
    this.abortedDrags.delete(id);
    const picked = resolvePicked();
    const home: LngLatTuple = resting ? [resting[0], resting[1]] : [picked[0], picked[1]];
    this.dragHomes.set(id, home);
    this.movedDrags.delete(id);
    this.committedTouchDrags.delete(id);
    this.dragging.add(id);
    return { started: true, home };
  }

  handleDrag(id: string, position: LngLatTuple, draggable: boolean, valid: boolean): boolean {
    // Check suppression before `draggable` so an active drag cannot visually slide while disabled mid-pinch.
    if (this.isSuppressed() || this.abortedDrags.has(id)) {
      this.revertPin(id, { clearTracking: false, markAborted: true });
      return false;
    }
    if (!draggable || !valid) return false;
    if (this.lastInputWasTouch && !this.committedTouchDrags.has(id)) {
      const pending = this.pendingCommits.get(id) ?? { timer: null, position: null };
      pending.position = [position[0], position[1]];
      this.pendingCommits.set(id, pending);
      if (pending.timer === null) {
        pending.timer = this.clock.setTimeout(() => {
          pending.timer = null;
          if (
            !pending.position ||
            this.isSuppressed() ||
            this.abortedDrags.has(id) ||
            !this.dragging.has(id)
          ) {
            pending.position = null;
            return;
          }
          const next = pending.position;
          pending.position = null;
          this.committedTouchDrags.add(id);
          this.movedDrags.add(id);
          this.callbacks.onMove(id, next[0], next[1]);
        }, TOUCH_DRAG_COMMIT_MS);
      }
      return true;
    }
    this.movedDrags.add(id);
    this.callbacks.onMove(id, position[0], position[1]);
    return true;
  }

  handleDragEnd(id: string, position: LngLatTuple, valid: boolean): DragEndOutcome {
    this.cancelPendingCommit(id);
    this.committedTouchDrags.delete(id);
    const wasAborted = this.abortedDrags.delete(id) || this.isSuppressed();
    if (wasAborted) {
      this.revertPin(id, { clearTracking: true, markAborted: false });
      this.callbacks.onSpread();
      if (this.activeTouches === 0 && !this.isSuppressed()) {
        this.callbacks.onRestoreAllDragging();
      }
      return "reverted";
    }
    if (!valid) {
      this.revertPin(id, { clearTracking: true, markAborted: false });
      this.callbacks.onSpread();
      return "refused";
    }
    this.dragging.delete(id);
    this.dragHomes.delete(id);
    this.movedDrags.delete(id);
    this.restPositions.set(id, [position[0], position[1]]);
    return "placed";
  }

  cancelPendingCommit(id: string): void {
    const pending = this.pendingCommits.get(id);
    if (!pending) return;
    if (pending.timer !== null) {
      this.clock.clearTimeout(pending.timer);
      pending.timer = null;
    }
    pending.position = null;
  }

  remove(id: string): void {
    this.cancelPendingCommit(id);
    this.pendingCommits.delete(id);
    this.committedTouchDrags.delete(id);
    this.dragging.delete(id);
    this.movedDrags.delete(id);
    this.abortedDrags.delete(id);
    this.dragHomes.delete(id);
    this.restPositions.delete(id);
  }

  clear(): void {
    this.clearCooldownTimer();
    this.cancelAllPendingCommits();
    this.pendingCommits.clear();
    this.committedTouchDrags.clear();
    this.dragging.clear();
    this.movedDrags.clear();
    this.abortedDrags.clear();
    this.dragHomes.clear();
    this.restPositions.clear();
  }

  /** Single revert transition used by multi-touch abort, touch end cleanup, drag suppression, and invalid drop. */
  private revertPin(id: string, options: { clearTracking: boolean; markAborted: boolean }): void {
    this.cancelPendingCommit(id);
    if (options.markAborted) this.abortedDrags.add(id);
    const home = this.dragHomes.get(id) ?? this.restPositions.get(id);
    const wasMoved = this.movedDrags.delete(id);
    if (home) {
      this.callbacks.onRevertVisual(id, home, { clearDragging: options.clearTracking });
      if (wasMoved) this.callbacks.onMove(id, home[0], home[1]);
    }
    if (options.clearTracking) {
      this.dragging.delete(id);
      this.dragHomes.delete(id);
      this.committedTouchDrags.delete(id);
    }
  }

  private cancelAllPendingCommits(): void {
    for (const id of this.pendingCommits.keys()) {
      this.cancelPendingCommit(id);
    }
  }

  private clearCooldownTimer(): void {
    if (this.cooldownTimer !== null) {
      this.clock.clearTimeout(this.cooldownTimer);
      this.cooldownTimer = null;
    }
  }
}
