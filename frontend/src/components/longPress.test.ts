// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { LONG_PRESS_MOVE_PX, LONG_PRESS_MS, bindLongPress } from "./longPress";

function dispatchTouch(
  el: HTMLElement,
  type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
  touches: Array<{ clientX: number; clientY: number }>,
) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, "touches", { value: touches });
  el.dispatchEvent(event);
}

describe("bindLongPress", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fires after 480 ms when a single finger stays within 8 px", () => {
    vi.useFakeTimers();
    const el = document.createElement("div");
    const onLongPress = vi.fn();
    const binding = bindLongPress(el, { onLongPress });

    dispatchTouch(el, "touchstart", [{ clientX: 100, clientY: 200 }]);
    dispatchTouch(el, "touchmove", [{ clientX: 100 + LONG_PRESS_MOVE_PX, clientY: 200 }]);
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(onLongPress).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledWith({ x: 100, y: 200 }, el);

    binding.dispose();
  });

  it("cancels when finger moves beyond 8 px", () => {
    vi.useFakeTimers();
    const el = document.createElement("div");
    const onLongPress = vi.fn();
    const binding = bindLongPress(el, { onLongPress });

    dispatchTouch(el, "touchstart", [{ clientX: 100, clientY: 200 }]);
    dispatchTouch(el, "touchmove", [{ clientX: 100 + LONG_PRESS_MOVE_PX + 1, clientY: 200 }]);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    binding.dispose();
  });

  it("cancels on multi-touch, touchend, touchcancel, manual cancel, and dispose", () => {
    vi.useFakeTimers();
    const el = document.createElement("div");
    const onLongPress = vi.fn();
    const binding = bindLongPress(el, { onLongPress });

    // Multi-touch on touchmove
    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    dispatchTouch(el, "touchmove", [
      { clientX: 10, clientY: 20 },
      { clientX: 30, clientY: 40 },
    ]);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    // Touchend
    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    dispatchTouch(el, "touchend", []);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    // Touchcancel
    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    dispatchTouch(el, "touchcancel", []);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    // Manual cancel
    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    binding.cancel();
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    // Dispose cancels pending timer and detaches listeners
    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    binding.dispose();
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("respects shouldStart, shouldContinue, and shouldFire guards", () => {
    vi.useFakeTimers();
    const el = document.createElement("div");
    const onLongPress = vi.fn();
    let allowStart = false;
    let allowContinue = true;
    let allowFire = true;

    const binding = bindLongPress(el, {
      onLongPress,
      shouldStart: () => allowStart,
      shouldContinue: () => allowContinue,
      shouldFire: () => allowFire,
    });

    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    allowStart = true;
    allowFire = false;
    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    allowFire = true;
    allowContinue = false;
    dispatchTouch(el, "touchstart", [{ clientX: 10, clientY: 20 }]);
    dispatchTouch(el, "touchmove", [{ clientX: 10, clientY: 20 }]);
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onLongPress).not.toHaveBeenCalled();

    binding.dispose();
  });
});
