// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { googleMapsIcon } from "./googleMapsIcon";

describe("googleMapsIcon", () => {
  it("draws a four-colour pin and hides it from the accessible name", () => {
    const icon = googleMapsIcon();
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.querySelectorAll("title")).toHaveLength(0);
    expect([...icon.querySelectorAll("[fill]")].map((node) => node.getAttribute("fill"))).toEqual([
      "#FBBC04",
      "#EA4335",
      "#34A853",
      "#4285F4",
      "#fff",
    ]);
  });

  it("gives each pin its own clip id", () => {
    const first = googleMapsIcon().querySelector("clipPath")?.id;
    const second = googleMapsIcon().querySelector("clipPath")?.id;
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);
  });
});
