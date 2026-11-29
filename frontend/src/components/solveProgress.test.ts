import { describe, expect, it } from "vitest";
import { solveProgressLabel } from "./solveProgress";

describe("solveProgressLabel", () => {
  it("shows computing messages and then loading and preparing", () => {
    expect(solveProgressLabel("idle", 0, null)).toBeNull();
    expect(solveProgressLabel("computing", 0, null)).toBe("正在計算最短路徑…");
    expect(solveProgressLabel("computing", 3, null)).toBe("正在計算最短路徑…已等待 3 秒");
    expect(solveProgressLabel("loading", 0, null)).toBe("正在載入搜尋動畫…");
    expect(solveProgressLabel("preparing", 0, 40)).toBe("正在準備搜尋動畫…40%");
  });
});