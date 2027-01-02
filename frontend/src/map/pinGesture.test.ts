import { describe, expect, it, vi } from "vitest";
import {
  MULTI_TOUCH_COOLDOWN_MS,
  PinGestureStateMachine,
  TOUCH_DRAG_COMMIT_MS,
  isMultiTouchSuppressed,
  type GestureClock,
  type LngLatTuple,
  type PinGestureCallbacks,
} from "./pinGesture";

interface ScheduledTimer {
  id: number;
  at: number;
  fn: () => void;
  cancelled: boolean;
}

class FakeClock implements GestureClock {
  private currentMs = 1000;
  private nextId = 1;
  private timers: ScheduledTimer[] = [];

  now(): number {
    return this.currentMs;
  }

  setTimeout(fn: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.push({ id, at: this.currentMs + ms, fn, cancelled: false });
    return id;
  }

  clearTimeout(handle: unknown): void {
    const timer = this.timers.find((t) => t.id === handle);
    if (timer) timer.cancelled = true;
  }

  advanceBy(ms: number): void {
    const target = this.currentMs + ms;
    while (true) {
      const next = this.timers
        .filter((t) => !t.cancelled && t.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.currentMs = next.at;
      next.cancelled = true;
      next.fn();
    }
    this.currentMs = target;
  }

  pendingCount(): number {
    return this.timers.filter((t) => !t.cancelled).length;
  }
}

function createHarness() {
  const clock = new FakeClock();
  const callbacks: PinGestureCallbacks = {
    onRevertVisual: vi.fn(),
    onMove: vi.fn(),
    onDisableAllDragging: vi.fn(),
    onRestoreAllDragging: vi.fn(),
    onDisableMarkerDragging: vi.fn(),
    onCancelPresses: vi.fn(),
    onSpread: vi.fn(),
  };
  const machine = new PinGestureStateMachine(callbacks, clock);
  return { clock, callbacks, machine };
}

describe("isMultiTouchSuppressed", () => {
  it("suppresses during 2+ touches and within the release cooldown", () => {
    expect(isMultiTouchSuppressed(0, -1, 1000)).toBe(false);
    expect(isMultiTouchSuppressed(1, -1, 1000)).toBe(false);
    expect(isMultiTouchSuppressed(2, -1, 1000)).toBe(true);
    expect(isMultiTouchSuppressed(3, 900, 1000)).toBe(true);
    expect(isMultiTouchSuppressed(1, 1000, 1000 + MULTI_TOUCH_COOLDOWN_MS - 1)).toBe(true);
    expect(isMultiTouchSuppressed(1, 1000, 1000 + MULTI_TOUCH_COOLDOWN_MS)).toBe(false);
    expect(isMultiTouchSuppressed(0, 1000, 1000 + MULTI_TOUCH_COOLDOWN_MS)).toBe(false);
  });
});

describe("PinGestureStateMachine", () => {
  it("defers the first touch drag onMove by 100 ms and commits latest point when no second finger lands", () => {
    const { clock, callbacks, machine } = createHarness();
    const home: LngLatTuple = [120.98, 23.91];
    machine.setRestPosition("f1", home);

    machine.handleContainerTouchStart(1);
    const start = machine.handleDragStart("f1", [121.21, 23.85], () => [121.21, 23.85]);
    expect(start).toEqual({ started: true, home });

    // Early drag events are buffered until TOUCH_DRAG_COMMIT_MS elapses.
    expect(machine.handleDrag("f1", [121.1, 23.9], true, true)).toBe(true);
    expect(machine.handleDrag("f1", [121.22, 23.86], true, true)).toBe(true);
    clock.advanceBy(TOUCH_DRAG_COMMIT_MS - 1);
    expect(callbacks.onMove).not.toHaveBeenCalled();

    clock.advanceBy(1);
    expect(callbacks.onMove).toHaveBeenCalledTimes(1);
    expect(callbacks.onMove).toHaveBeenCalledWith("f1", 121.22, 23.86);

    // Subsequent moves after commit emit immediately.
    machine.handleDrag("f1", [121.25, 23.87], true, true);
    expect(callbacks.onMove).toHaveBeenCalledTimes(2);
    expect(callbacks.onMove).toHaveBeenLastCalledWith("f1", 121.25, 23.87);

    expect(machine.handleDragEnd("f1", [121.25, 23.87], true)).toBe("placed");
    expect(machine.hasActiveDrags()).toBe(false);
  });

  it("emits mouse drags immediately without 100 ms defer", () => {
    const { callbacks, machine } = createHarness();
    machine.setRestPosition("f1", [120.98, 23.91]);

    machine.recordMouseDown();
    machine.handleDragStart("f1", [120.98, 23.91], () => [120.98, 23.91]);
    machine.handleDrag("f1", [121.1, 23.92], true, true);

    expect(callbacks.onMove).toHaveBeenCalledTimes(1);
    expect(callbacks.onMove).toHaveBeenCalledWith("f1", 121.1, 23.92);
    expect(machine.handleDragEnd("f1", [121.1, 23.92], true)).toBe("placed");
  });

  it("latches multi-touch pinch, cancels deferred commit, and reverts once to pre-drag home", () => {
    const { clock, callbacks, machine } = createHarness();
    const home: LngLatTuple = [120.98, 23.91];
    machine.setRestPosition("f1", home);

    machine.handleContainerTouchStart(1);
    machine.handleDragStart("f1", [121.21, 23.85], () => [121.21, 23.85]);
    machine.handleDrag("f1", [121.21, 23.85], true, true);
    expect(callbacks.onMove).not.toHaveBeenCalled();

    // Second finger lands before 100 ms defer expires.
    machine.handleContainerTouchStart(2);
    expect(machine.isSuppressed()).toBe(true);
    expect(machine.isAborted("f1")).toBe(true);
    expect(callbacks.onCancelPresses).toHaveBeenCalledTimes(1);
    expect(callbacks.onDisableAllDragging).toHaveBeenCalledTimes(1);
    expect(callbacks.onRevertVisual).toHaveBeenCalledWith("f1", home, { clearDragging: false });
    expect(callbacks.onMove).not.toHaveBeenCalled();

    // Advancing past commit window must not fire the canceled commit.
    clock.advanceBy(TOUCH_DRAG_COMMIT_MS + 50);
    expect(callbacks.onMove).not.toHaveBeenCalled();

    // Lingering drag event during pinch reverts visual even when draggable is false.
    expect(machine.handleDrag("f1", [121.3, 23.8], false, true)).toBe(false);
    expect(callbacks.onRevertVisual).toHaveBeenLastCalledWith("f1", home, { clearDragging: false });

    // Lifting fingers keeps pinch latched through cooldown.
    vi.mocked(callbacks.onRestoreAllDragging).mockClear();
    machine.handleContainerTouchEnd(1);
    expect(machine.isSuppressed()).toBe(true);
    machine.handleContainerTouchEnd(0);
    expect(machine.isSuppressed()).toBe(true);
    expect(callbacks.onRevertVisual).toHaveBeenLastCalledWith("f1", home, { clearDragging: true });
    expect(callbacks.onSpread).toHaveBeenCalledTimes(1);
    expect(callbacks.onRestoreAllDragging).not.toHaveBeenCalled();

    // Late dragend after touchend(0) reports reverted and does not emit duplicate onMove.
    expect(machine.handleDragEnd("f1", [121.3, 23.8], true)).toBe("reverted");
    expect(callbacks.onMove).not.toHaveBeenCalled();

    // After cooldown expires, draggability is restored and suppression lifts.
    clock.advanceBy(MULTI_TOUCH_COOLDOWN_MS - 1);
    expect(callbacks.onRestoreAllDragging).not.toHaveBeenCalled();
    clock.advanceBy(1);
    expect(machine.isSuppressed()).toBe(false);
    expect(callbacks.onRestoreAllDragging).toHaveBeenCalledTimes(1);
  });

  it("emits a single revert onMove when a pinch lands after the 100 ms touch drag commit", () => {
    const { clock, callbacks, machine } = createHarness();
    const home: LngLatTuple = [120.98, 23.91];
    machine.setRestPosition("f1", home);

    machine.handleContainerTouchStart(1);
    machine.handleDragStart("f1", [121.21, 23.85], () => [121.21, 23.85]);
    machine.handleDrag("f1", [121.21, 23.85], true, true);
    clock.advanceBy(TOUCH_DRAG_COMMIT_MS);
    expect(callbacks.onMove).toHaveBeenCalledTimes(1);
    expect(callbacks.onMove).toHaveBeenCalledWith("f1", 121.21, 23.85);

    machine.handleContainerTouchStart(2);
    expect(callbacks.onMove).toHaveBeenCalledTimes(2);
    expect(callbacks.onMove).toHaveBeenLastCalledWith("f1", home[0], home[1]);

    machine.handleContainerTouchEnd(1);
    machine.handleContainerTouchEnd(0);
    expect(machine.handleDragEnd("f1", [121.21, 23.85], true)).toBe("reverted");
    // No duplicate revert onMove emitted on dragend.
    expect(callbacks.onMove).toHaveBeenCalledTimes(2);
  });

  it("does not restore dragging early when a second pinch extends cooldown", () => {
    const { clock, callbacks, machine } = createHarness();
    machine.handleContainerTouchStart(2);
    machine.handleContainerTouchEnd(0);

    clock.advanceBy(150);
    expect(callbacks.onRestoreAllDragging).not.toHaveBeenCalled();

    // Second pinch resets the cooldown window.
    machine.handleContainerTouchStart(2);
    machine.handleContainerTouchEnd(0);

    clock.advanceBy(MULTI_TOUCH_COOLDOWN_MS - 1);
    expect(callbacks.onRestoreAllDragging).not.toHaveBeenCalled();
    expect(machine.isSuppressed()).toBe(true);

    clock.advanceBy(1);
    expect(callbacks.onRestoreAllDragging).toHaveBeenCalledTimes(1);
    expect(machine.isSuppressed()).toBe(false);
  });

  it("reverts invalid drop through the same revert path and reports refused", () => {
    const { callbacks, machine } = createHarness();
    const home: LngLatTuple = [120.98, 23.91];
    machine.setRestPosition("f1", home);

    machine.recordMouseDown();
    machine.handleDragStart("f1", home, () => home);
    machine.handleDrag("f1", [121.1, 23.9], true, true);
    expect(callbacks.onMove).toHaveBeenCalledWith("f1", 121.1, 23.9);

    expect(machine.handleDragEnd("f1", [119.0, 23.0], false)).toBe("refused");
    expect(callbacks.onRevertVisual).toHaveBeenCalledWith("f1", home, { clearDragging: true });
    expect(callbacks.onMove).toHaveBeenLastCalledWith("f1", home[0], home[1]);
    expect(callbacks.onSpread).toHaveBeenCalledTimes(1);
  });

  it("cancels pending timers on clear and ignores aborted dragstart", () => {
    const { clock, callbacks, machine } = createHarness();
    const home: LngLatTuple = [120.98, 23.91];
    machine.setRestPosition("f1", home);

    machine.handleContainerTouchStart(1);
    machine.handleDragStart("f1", home, () => home);
    machine.handleDrag("f1", [121.2, 23.9], true, true);
    expect(clock.pendingCount()).toBe(1);

    machine.clear();
    expect(clock.pendingCount()).toBe(0);
    clock.advanceBy(TOUCH_DRAG_COMMIT_MS);
    expect(callbacks.onMove).not.toHaveBeenCalled();

    // Marker touchstart with 2 fingers aborts and disables marker dragging immediately.
    machine.setRestPosition("f1", home);
    machine.handleContainerTouchStart(2);
    expect(machine.handleMarkerTouchStart("f1", 2)).toBe(true);
    expect(callbacks.onDisableMarkerDragging).toHaveBeenCalledWith("f1");
    expect(machine.handleDragStart("f1", [121.5, 24.0], () => [121.5, 24.0])).toEqual({
      started: false,
      home,
    });
  });

  it("allows mouse drag after a pinch touches a pin and cooldown expires", () => {
    const { clock, callbacks, machine } = createHarness();
    const home: LngLatTuple = [120.98, 23.91];
    machine.setRestPosition("f1", home);

    // Pinch touches pin directly, then both fingers lift without firing dragend.
    machine.handleContainerTouchStart(2);
    expect(machine.handleMarkerTouchStart("f1", 2)).toBe(true);
    expect(machine.isAborted("f1")).toBe(true);

    machine.handleContainerTouchEnd(1);
    machine.handleContainerTouchEnd(0);
    expect(machine.isSuppressed()).toBe(true);

    // Wait for cooldown to expire.
    clock.advanceBy(MULTI_TOUCH_COOLDOWN_MS);
    expect(machine.isSuppressed()).toBe(false);
    expect(machine.isAborted("f1")).toBe(false);

    // Subsequent mouse drag on the same pin succeeds immediately (no touchstart).
    machine.recordMouseDown();
    expect(machine.handleDragStart("f1", home, () => home)).toEqual({
      started: true,
      home,
    });
    expect(machine.handleDrag("f1", [121.1, 23.92], true, true)).toBe(true);
    expect(callbacks.onMove).toHaveBeenCalledWith("f1", 121.1, 23.92);
    expect(machine.handleDragEnd("f1", [121.1, 23.92], true)).toBe("placed");
  });

  it("clears stale aborted flag on dragstart when not suppressed", () => {
    const { callbacks, machine } = createHarness();
    const home: LngLatTuple = [120.98, 23.91];
    machine.setRestPosition("f1", home);

    // Simulate a pin flagged aborted outside an active multi-touch latch.
    expect(machine.handleMarkerTouchStart("f1", 2)).toBe(true);
    expect(machine.isSuppressed()).toBe(false);
    expect(machine.isAborted("f1")).toBe(true);

    machine.recordMouseDown();
    expect(machine.handleDragStart("f1", home, () => home)).toEqual({
      started: true,
      home,
    });
    expect(machine.isAborted("f1")).toBe(false);
    expect(machine.handleDrag("f1", [121.15, 23.95], true, true)).toBe(true);
    expect(callbacks.onMove).toHaveBeenCalledWith("f1", 121.15, 23.95);
    expect(machine.handleDragEnd("f1", [121.15, 23.95], true)).toBe("placed");
  });

  it("keeps rest position unchanged while dragging or suppressed", () => {
    const { callbacks, machine } = createHarness();
    machine.setRestPosition("f1", [120.98, 23.91]);
    machine.recordMouseDown();
    machine.handleDragStart("f1", [120.98, 23.91], () => [120.98, 23.91]);

    // Syncing a new coordinate while dragging must not overwrite home.
    machine.setRestPosition("f1", [121.5, 24.5]);
    expect(machine.handleDragEnd("f1", [119.0, 23.0], false)).toBe("refused");
    expect(callbacks.onRevertVisual).toHaveBeenCalledWith("f1", [120.98, 23.91], { clearDragging: true });
  });
});
