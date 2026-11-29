import { describe, expect, it } from "vitest";
import { sheetReducer, type SheetSize } from "./sheet";

describe("sheetReducer", () => {
  it("toggles the handle between expanded and collapsed", () => {
    expect(sheetReducer("collapsed", { type: "tap" })).toBe("expanded");
    expect(sheetReducer("expanded", { type: "tap" })).toBe("collapsed");
    expect(sheetReducer("half", { type: "tap" })).toBe("expanded");
  });

  it("toggles on a drag in either direction, including a short one", () => {
    const drags = [41, -41, 200, -300, 500, -500, 40, -40, 1, -1];
    for (const dy of drags) {
      expect(sheetReducer("expanded", { type: "drag", dy })).toBe("collapsed");
      expect(sheetReducer("collapsed", { type: "drag", dy })).toBe("expanded");
      expect(sheetReducer("half", { type: "drag", dy })).toBe("expanded");
    }
  });

  it("resultShown stops at half from any size", () => {
    const sizes: SheetSize[] = ["collapsed", "half", "expanded"];
    for (const size of sizes) expect(sheetReducer(size, { type: "resultShown" })).toBe("half");
  });

  it("set jumps to the given size", () => {
    expect(sheetReducer("collapsed", { type: "set", size: "expanded" })).toBe("expanded");
    expect(sheetReducer("expanded", { type: "set", size: "half" })).toBe("half");
    expect(sheetReducer("half", { type: "set", size: "collapsed" })).toBe("collapsed");
  });
});
