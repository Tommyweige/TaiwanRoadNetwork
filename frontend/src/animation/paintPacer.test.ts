import { describe, expect, it } from "vitest";
import { PaintPacer } from "./paintPacer";

/** Feeds frames `gap` ms apart; returns how many of them painted. */
function run(p: PaintPacer, from: number, frames: number, gap: number): number {
  let painted = 0;
  for (let i = 0; i < frames; i++) if (p.frame(from + i * gap)) painted++;
  return painted;
}

describe("PaintPacer", () => {
  it("paints every other 60 Hz frame at a 31 ms interval and keeps that rate", () => {
    const p = new PaintPacer(31, 250);
    expect(run(p, 0, 120, 1000 / 60)).toBe(60);
    expect(p.intervalMs).toBe(31);
  });

  it("doubles the interval while frames stay slow, up to the cap", () => {
    const p = new PaintPacer(31, 250);
    run(p, 0, 15, 40);
    expect(p.intervalMs).toBe(62);
    run(p, 1000, 100, 40);
    expect(p.intervalMs).toBe(250);
  });

  it("does not speed back up once frames recover", () => {
    const p = new PaintPacer(31, 250);
    run(p, 0, 15, 40);
    run(p, 600, 200, 1000 / 60);
    expect(p.intervalMs).toBe(62);
  });

  it("ignores a single long gap such as a hidden tab", () => {
    const p = new PaintPacer(31, 250);
    run(p, 0, 30, 1000 / 60);
    p.frame(5000);
    run(p, 5017, 30, 1000 / 60);
    expect(p.intervalMs).toBe(31);
  });

  it("spaces the next paint from a forced one", () => {
    const p = new PaintPacer(250, 250);
    p.painted(1000);
    expect(p.frame(1100)).toBe(false);
    expect(p.frame(1250)).toBe(true);
  });
});
