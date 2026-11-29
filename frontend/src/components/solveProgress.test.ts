import { describe, expect, it } from "vitest";
import { solveProgressLabel, solveProgressPercent } from "./solveProgress";

describe("solveProgressLabel", () => {
  it("shows computing messages and then loading and preparing", () => {
    expect(solveProgressLabel("idle", 0, null)).toBeNull();
    expect(solveProgressLabel("computing", 0, null)).toBe("正在計算最短路徑…");
    expect(solveProgressLabel("computing", 3, null)).toBe("正在計算最短路徑…已等待 3 秒");
    expect(solveProgressLabel("loading", 0, null)).toBe("正在載入搜尋動畫…");
    expect(solveProgressLabel("preparing", 0, 40)).toBe("正在準備搜尋動畫…40%");
  });
});

describe("solveProgressPercent", () => {
  it("ramps through computing, loading, and preparing", () => {
    expect(solveProgressPercent("idle", 0, null)).toBeNull();
    expect(solveProgressPercent("computing", 0, null)).toBeGreaterThanOrEqual(3);
    expect(solveProgressPercent("loading", 0, null)).toBe(55);
    expect(solveProgressPercent("preparing", 0, 50)).toBe(80);
    expect(solveProgressPercent("preparing", 0, 100)).toBe(100);
  });
});