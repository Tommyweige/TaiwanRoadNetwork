import { describe, expect, it } from "vitest";
import { DESTINATION_ID } from "./destination";
import type { Destination } from "./destination";
import type { Friend } from "./friends";
import type { SnapCheckPoint, SnapCheckResult } from "../types/api";
import {
  SEARCH_SNAP_MAX_M,
  allPointsOffRoad,
  fixedCheckPoints,
  meetingCheckPoints,
  pointWarnings,
  searchPlacement,
  toChecks,
  warningSummary,
} from "./checks";

const OFF_A = "a的位置不在路邊，請他重新放一次";
const OFF_SELF = "你的位置不在路邊，請重新放一次";
const ISLAND = "和其他人不在同一塊路網，車子到不了";

function friend(id: string, lng: number, lat: number): Friend {
  return { id, slot: 0, name: id, color: "#00E5FF", lng, lat };
}

function point(id: string, lng: number, lat: number): SnapCheckPoint {
  return { id, lng, lat };
}

function snap(id: string, over: Partial<SnapCheckResult> = {}): SnapCheckResult {
  return {
    id,
    ok: true,
    snap_distance_m: 12,
    snapped_lng: 121.5,
    snapped_lat: 25,
    island: 0,
    ...over,
  };
}

function checked(lng: number, lat: number, result: SnapCheckResult) {
  return { lng, lat, result };
}

const A = friend("a", 121.5, 25);
const B = friend("b", 121.6, 25.1);
const DEST: Destination = { lng: 121.7, lat: 25.2, name: "台北101" };

describe("check points", () => {
  it("lists friends in display order", () => {
    expect(meetingCheckPoints([A, B])).toEqual([
      { id: "a", lng: 121.5, lat: 25 },
      { id: "b", lng: 121.6, lat: 25.1 },
    ]);
    expect(meetingCheckPoints([])).toEqual([]);
  });

  it("lists the destination first, then friends, and skips a missing destination", () => {
    expect(fixedCheckPoints(DEST, [A, B])).toEqual([
      { id: DESTINATION_ID, lng: 121.7, lat: 25.2 },
      { id: "a", lng: 121.5, lat: 25 },
      { id: "b", lng: 121.6, lat: 25.1 },
    ]);
    expect(fixedCheckPoints(null, [A])).toEqual([{ id: "a", lng: 121.5, lat: 25 }]);
    expect(fixedCheckPoints(DEST, [])).toEqual([{ id: DESTINATION_ID, lng: 121.7, lat: 25.2 }]);
  });
});

describe("toChecks", () => {
  it("pairs each sent point with its result and ignores unknown ids", () => {
    const sent = [point("a", 121.5, 25), point("b", 121.6, 25.1)];
    const resultA = snap("a", { ok: false, snap_distance_m: 571, island: null });
    const resultB = snap("b", { island: 1 });
    const checks = toChecks(sent, [resultB, snap("other"), resultA]);
    expect(checks).toEqual({
      a: { lng: 121.5, lat: 25, result: resultA },
      b: { lng: 121.6, lat: 25.1, result: resultB },
    });
    expect(checks.other).toBeUndefined();
  });

  it("omits a sent point that has no result", () => {
    expect(toChecks([point("a", 1, 2)], [])).toEqual({});
  });
});

describe("pointWarnings", () => {
  const here = point("a", 121.5, 25);

  it("warns when the snap is too far, rounding the distance", () => {
    const checks = {
      a: checked(121.5, 25, snap("a", { ok: false, snap_distance_m: 571.4, island: 1 })),
    };
    expect(pointWarnings([here], checks, undefined, { a: "a" })).toEqual({ a: OFF_A });
  });

  it("uses self wording when the off-road point is you", () => {
    const checks = {
      a: checked(121.5, 25, snap("a", { ok: false, snap_distance_m: 571.4, island: 1 })),
    };
    expect(pointWarnings([here], checks, undefined, { a: "我" }, "a")).toEqual({ a: OFF_SELF });
  });

  it("warns when the point is beyond 2 km", () => {
    const checks = {
      a: checked(121.5, 25, snap("a", { ok: false, snap_distance_m: null, snapped_lng: null, snapped_lat: null, island: null })),
    };
    expect(pointWarnings([here], checks, undefined, { a: "a" })).toEqual({ a: OFF_A });
  });

  it("warns the minority island in a meeting, using the earliest island when the counts tie", () => {
    const points = [point("c", 1, 1), point("a", 2, 2), point("b", 3, 3)];
    const checks = {
      c: checked(1, 1, snap("c", { island: 1 })),
      a: checked(2, 2, snap("a", { island: 0 })),
      b: checked(3, 3, snap("b", { island: 0 })),
    };
    expect(pointWarnings(points, checks)).toEqual({ c: ISLAND });

    const tied = [point("a", 2, 2), point("b", 3, 3)];
    expect(
      pointWarnings(tied, {
        a: checked(2, 2, snap("a", { island: 0 })),
        b: checked(3, 3, snap("b", { island: 1 })),
      }),
    ).toEqual({ b: ISLAND });
  });

  it("compares islands to the destination even when the friends are the majority", () => {
    const points = [point("a", 121.5, 25), point("b", 121.6, 25.1), point(DESTINATION_ID, 121.7, 25.2)];
    const checks = {
      a: checked(121.5, 25, snap("a", { island: 1 })),
      b: checked(121.6, 25.1, snap("b", { island: 1 })),
      [DESTINATION_ID]: checked(121.7, 25.2, snap(DESTINATION_ID, { island: 0 })),
    };
    expect(pointWarnings(points, checks, DESTINATION_ID)).toEqual({ a: ISLAND, b: ISLAND });
  });

  it("compares islands to the reference even when it is not the earliest point", () => {
    const points = [point("other", 121.2, 25), point("ref", 121.1, 24.9)];
    const checks = {
      other: checked(121.2, 25, snap("other", { island: 1 })),
      ref: checked(121.1, 24.9, snap("ref", { island: 0 })),
    };
    expect(pointWarnings(points, checks, "ref")).toEqual({ other: ISLAND });
  });

  it("uses the majority when the reference point has moved", () => {
    const points = [point(DESTINATION_ID, 122, 26), point("a", 1, 1), point("b", 2, 2), point("c", 3, 3)];
    const checks = {
      [DESTINATION_ID]: checked(121.7, 25.2, snap(DESTINATION_ID, { island: 9 })),
      a: checked(1, 1, snap("a", { island: 0 })),
      b: checked(2, 2, snap("b", { island: 0 })),
      c: checked(3, 3, snap("c", { island: 1 })),
    };
    expect(pointWarnings(points, checks, DESTINATION_ID)).toEqual({ c: ISLAND });
  });

  it("gives a moved point no warning until a check of its new coordinates arrives", () => {
    const checks = {
      a: checked(121.5, 25, snap("a", { ok: false, snap_distance_m: 571, island: 1 })),
    };
    expect(pointWarnings([point("a", 121.5000001, 25)], checks)).toEqual({});
  });

  it("never flags a null island, and a single current island produces no island warning", () => {
    const points = [point("n", 1, 1), point("a", 2, 2), point("b", 3, 3)];
    const checks = {
      n: checked(1, 1, snap("n", { island: null })),
      a: checked(2, 2, snap("a", { island: 0 })),
      b: checked(3, 3, snap("b", { island: 1 })),
    };
    expect(pointWarnings(points, checks)).toEqual({ b: ISLAND });

    expect(pointWarnings([point("a", 2, 2)], { a: checked(2, 2, snap("a", { island: 0 })) })).toEqual({});
    expect(
      pointWarnings([point("n", 1, 1), point("a", 2, 2)], {
        n: checked(1, 1, snap("n", { island: null })),
        a: checked(2, 2, snap("a", { island: 1 })),
      }),
    ).toEqual({});
  });
});

describe("searchPlacement", () => {
  it("snaps within 2 km and mentions the move only from 1 metre", () => {
    expect(SEARCH_SNAP_MAX_M).toBe(2000);
    expect(
      searchPlacement(121.5, 25, snap("s", { snap_distance_m: 571, snapped_lng: 121.51, snapped_lat: 25.01 })),
    ).toEqual({ lng: 121.51, lat: 25.01, message: "已移到最近的道路（571 公尺）" });
    expect(
      searchPlacement(121.5, 25, snap("s", { snap_distance_m: 0.4, snapped_lng: 121.5001, snapped_lat: 25.0001 })),
    ).toEqual({ lng: 121.5001, lat: 25.0001, message: null });
  });

  it("keeps the original coordinates when there is no result or the snap is beyond 2 km", () => {
    expect(searchPlacement(121.5, 25, null)).toEqual({ lng: 121.5, lat: 25, message: null });
    expect(
      searchPlacement(
        121.5,
        25,
        snap("s", { ok: false, snap_distance_m: null, snapped_lng: null, snapped_lat: null, island: null }),
      ),
    ).toEqual({ lng: 121.5, lat: 25, message: null });
  });
});

describe("allPointsOffRoad", () => {
  it("is true only when every point is checked and none are on the road", () => {
    const points = [
      { id: "a", lng: 1, lat: 2 },
      { id: "b", lng: 3, lat: 4 },
    ];
    expect(allPointsOffRoad(points, {})).toBe(false);
    expect(
      allPointsOffRoad(points, {
        a: { lng: 1, lat: 2, result: snap("a", { ok: false, snap_distance_m: 50, snapped_lng: null, snapped_lat: null, island: 1 }) },
        b: { lng: 3, lat: 4, result: snap("b", { ok: false, snap_distance_m: 50, snapped_lng: null, snapped_lat: null, island: 1 }) },
      }),
    ).toBe(true);
    expect(
      allPointsOffRoad(points, {
        a: { lng: 1, lat: 2, result: snap("a", { ok: true, snap_distance_m: 1, snapped_lng: 1, snapped_lat: 2, island: 1 }) },
        b: { lng: 3, lat: 4, result: snap("b", { ok: false, snap_distance_m: 50, snapped_lng: null, snapped_lat: null, island: 1 }) },
      }),
    ).toBe(false);
  });
});

describe("warningSummary", () => {
  it("joins warned points in order and is null when nothing is warned", () => {
    expect(
      warningSummary(
        { a: OFF_A, b: ISLAND },
        { a: "小美", b: "b" },
        ["b", "a"],
      ),
    ).toBe(`${ISLAND}；${OFF_A}`);
    expect(warningSummary({}, { a: "小美" }, ["a"])).toBeNull();
    expect(warningSummary({ a: OFF_A }, { a: "小美" }, ["a"])).toBe(OFF_A);
  });
});
