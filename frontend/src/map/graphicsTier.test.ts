import { describe, expect, it } from "vitest";
import { FrameWatch, WARMUP_MS, isSoftwareRenderer } from "./graphicsTier";

describe("isSoftwareRenderer", () => {
  it("flags software rasterisers only", () => {
    expect(isSoftwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)")).toBe(true);
    expect(isSoftwareRenderer("llvmpipe (LLVM 15.0.7, 256 bits)")).toBe(true);
    expect(isSoftwareRenderer("ANGLE (Microsoft Basic Render Driver Direct3D11)")).toBe(true);
    expect(isSoftwareRenderer("Apple GPU")).toBe(false);
    expect(isSoftwareRenderer("ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)")).toBe(false);
    expect(isSoftwareRenderer(null)).toBe(false);
  });
});

describe("FrameWatch", () => {
  it("stays quiet at a normal frame rate", () => {
    const watch = new FrameWatch();
    let t = 0;
    for (let i = 0; i < 200; i++) expect(watch.frame((t += 16))).toBeNull();
  });

  it("fires once after a few slow frames", () => {
    const watch = new FrameWatch();
    let t = 0;
    watch.frame(t);
    watch.frame(WARMUP_MS - 10);
    t = WARMUP_MS + 6;
    watch.frame(t);
    expect(watch.frame((t += 500))).toBeNull();
    expect(watch.frame((t += 500))).toBeNull();
    expect(watch.frame((t += 500))).toBe("slow");
    expect(watch.frame(t + 500)).toBeNull();
  });

  it("fires on one long stall, but not on a hidden tab's pause", () => {
    const hidden = new FrameWatch();
    hidden.frame(0);
    expect(hidden.frame(10_000, true)).toBeNull();
    const stalled = new FrameWatch();
    stalled.frame(0);
    stalled.frame(WARMUP_MS);
    expect(stalled.frame(WARMUP_MS + 5000)).toBe("stall");
  });

  it("a reset (page shown again) forgets the time away", () => {
    const watch = new FrameWatch();
    watch.frame(0);
    watch.reset();
    expect(watch.frame(60_000)).toBeNull();
    expect(watch.frame(60_016)).toBeNull();
  });

  it("ignores slow frames while the GPU warms up (shader compile, buffer upload)", () => {
    const watch = new FrameWatch();
    let t = 0;
    watch.frame(t);
    for (let i = 0; i < 2; i++) expect(watch.frame((t += 450))).toBeNull();
    // Warm-up over: the same burst now counts.
    for (let i = 0; i < 2; i++) expect(watch.frame((t += 450))).toBeNull();
    expect(watch.frame(t + 450)).toBe("slow");
  });

  it("one slow frame among fast ones is fine", () => {
    const watch = new FrameWatch();
    let t = 0;
    for (let i = 0; i < 20; i++) expect(watch.frame((t += i % 10 === 5 ? 600 : 16))).toBeNull();
  });
});
