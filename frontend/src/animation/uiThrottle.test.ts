import { describe, expect, it } from "vitest";
import { shouldEmitUiUpdate, UI_UPDATE_MS } from "./uiThrottle";

describe("uiThrottle", () => {
  it("allows about four updates per second", () => {
    expect(UI_UPDATE_MS).toBe(250);
    expect(shouldEmitUiUpdate(0, 100)).toBe(false);
    expect(shouldEmitUiUpdate(0, 250)).toBe(true);
    expect(shouldEmitUiUpdate(250, 400)).toBe(false);
    expect(shouldEmitUiUpdate(250, 500)).toBe(true);
  });
});