import { describe, expect, it } from "vitest";
import { DRAG_THRESHOLD_PX, sheetReducer, type SheetSize } from "./sheet";

describe("sheetReducer", () => {
  it("cycles collapsed → half → expanded → collapsed on tap", () => {
    expect(sheetReducer("collapsed", { type: "tap" })).toBe("half");
    expect(sheetReducer("half", { type: "tap" })).toBe("expanded");
    expect(sheetReducer("expanded", { type: "tap" })).toBe("collapsed");
  });

  it("dragging down past the threshold goes one size smaller", () => {
    expect(sheetReducer("expanded", { type: "drag", dy: 41 })).toBe("half");
    expect(sheetReducer("half", { type: "drag", dy: 200 })).toBe("collapsed");
  });

  it("dragging up past the threshold goes one size larger", () => {
    expect(sheetReducer("collapsed", { type: "drag", dy: -41 })).toBe("half");
    expect(sheetReducer("half", { type: "drag", dy: -300 })).toBe("expanded");
  });

  it("clamps: down from collapsed stays collapsed, up from expanded stays expanded", () => {
    expect(sheetReducer("collapsed", { type: "drag", dy: 500 })).toBe("collapsed");
    expect(sheetReducer("expanded", { type: "drag", dy: -500 })).toBe("expanded");
  });

  it("drags within ±40 px leave the size unchanged", () => {
    expect(DRAG_THRESHOLD_PX).toBe(40);
    const sizes: SheetSize[] = ["collapsed", "half", "expanded"];
    for (const s of sizes) {
      expect(sheetReducer(s, { type: "drag", dy: 40 })).toBe(s);
      expect(sheetReducer(s, { type: "drag", dy: -40 })).toBe(s);
      expect(sheetReducer(s, { type: "drag", dy: 0 })).toBe(s);
    }
  });

  it("resultShown collapses from any size", () => {
    expect(sheetReducer("collapsed", { type: "resultShown" })).toBe("collapsed");
    expect(sheetReducer("half", { type: "resultShown" })).toBe("collapsed");
    expect(sheetReducer("expanded", { type: "resultShown" })).toBe("collapsed");
  });

  it("set jumps to the given size", () => {
    expect(sheetReducer("collapsed", { type: "set", size: "expanded" })).toBe("expanded");
    expect(sheetReducer("expanded", { type: "set", size: "half" })).toBe("half");
    expect(sheetReducer("half", { type: "set", size: "collapsed" })).toBe("collapsed");
  });
});
