import { describe, expect, it } from "vitest";
import type { SnapCheckResult } from "../types/api";
import { placementChecks, placementFromSnap } from "./placement";

const snap: SnapCheckResult = {
  id: "a",
  ok: true,
  snap_distance_m: 9,
  snapped_lng: 121.501,
  snapped_lat: 25.001,
  island: 0,
};

describe("placementFromSnap", () => {
  it("moves onto the road and mentions a snap of at least 1 m", () => {
    expect(placementFromSnap(121.5, 25, snap)).toEqual({
      lng: 121.501,
      lat: 25.001,
      message: "已移到最近的道路（9 公尺）",
      result: snap,
    });
  });
});

describe("placementChecks", () => {
  it("returns a check at the snapped coordinates", () => {
    expect(placementChecks("a", 121.501, 25.001, { ...snap, id: "a" })).toEqual({
      a: { lng: 121.501, lat: 25.001, result: { ...snap, id: "a" } },
    });
  });
});