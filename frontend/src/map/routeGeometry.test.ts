import { describe, expect, it } from "vitest";
import { formatKm } from "../components/format";
import type { FriendResult, SolveOk } from "../types/api";
import { LABEL_AT, meetingTitle, routeBounds, routeLabels, trimPath, type LonLat } from "./routeGeometry";

const straight: LonLat[] = [
  [0, 0],
  [1, 0],
  [2, 0],
];

function expectPoint(actual: LonLat | undefined, expected: LonLat) {
  expect(actual).toBeDefined();
  if (!actual) return;
  expect(actual[0]).toBeCloseTo(expected[0], 9);
  expect(actual[1]).toBeCloseTo(expected[1], 9);
}

describe("trimPath", () => {
  it("returns only the first point at fraction 0", () => {
    expect(trimPath(straight, 0)).toEqual([[0, 0]]);
  });

  it("returns half the path at fraction 0.5", () => {
    const out = trimPath(straight, 0.5);
    expect(out).toHaveLength(2);
    expectPoint(out[0], [0, 0]);
    expectPoint(out[1], [1, 0]);
  });

  it("returns a copy of the whole path at fraction 1", () => {
    const out = trimPath(straight, 1);
    expect(out).toEqual(straight);
    expect(out).not.toBe(straight);
  });

  it("interpolates inside an uneven first segment", () => {
    // first segment length 3, second length 1 -> total 4, half = 2 (inside first)
    const path: LonLat[] = [
      [0, 0],
      [3, 0],
      [4, 0],
    ];
    const out = trimPath(path, 0.5);
    expect(out).toHaveLength(2);
    expectPoint(out[0], [0, 0]);
    expectPoint(out[1], [2, 0]);
  });

  it("handles a single point and an empty path", () => {
    expect(trimPath([[121.5, 25]], 0.5)).toEqual([[121.5, 25]]);
    expect(trimPath([], 0.5)).toEqual([]);
  });

  it("clamps the fraction to 0..1", () => {
    expect(trimPath(straight, -1)).toEqual([[0, 0]]);
    expect(trimPath(straight, 2)).toEqual(straight);
  });
});

function friend(over: Partial<FriendResult>): FriendResult {
  return {
    friend_id: "a",
    name: "阿明",
    color: "#ff0000",
    snapped_lon: 0,
    snapped_lat: 0,
    snap_distance_m: 0,
    distance_m: 1234,
    path: [
      [0, 0],
      [2, 0],
    ],
    visited_nodes: 0,
    explored_edges: 0,
    execution_time_ms: 0,
    ...over,
  };
}

function result(over: Partial<SolveOk> = {}): SolveOk {
  return {
    status: "ok",
    run_id: "r",
    objective: "min_sum",
    region_bbox: [0, 0, 1, 1],
    meeting: { node_id: 1, lon: 2, lat: 0, county: "臺北市", district: "大安區" },
    total_distance_m: 0,
    max_distance_m: 0,
    tie_note: "",
    friends: [
      friend({}),
      friend({
        friend_id: "b",
        name: "小華",
        color: "#00ff00",
        distance_m: 500,
        path: [
          [4, 0],
          [2, 0],
        ],
      }),
    ],
    nearby_places: [],
    notes: [],
    ...over,
  };
}

describe("routeLabels", () => {
  it("exports LABEL_AT = 0.5", () => {
    expect(LABEL_AT).toBe(0.5);
  });

  it("places one label per friend at LABEL_AT of the revealed route with name and distance", () => {
    const [a, b, ...more] = routeLabels(result(), 0.5);
    expect(more).toEqual([]);
    if (!a || !b) throw new Error("expected two labels");
    expect(a.friendId).toBe("a");
    expect(a.color).toBe("#ff0000");
    expect(a.text).toBe(`阿明 · ${formatKm(1234)}`);
    // 0.5 * 0.5 = 0.25 of a length-2 path
    expectPoint(a.position, [0.5, 0]);
    expect(b.friendId).toBe("b");
    expect(b.color).toBe("#00ff00");
    expect(b.text).toBe(`小華 · ${formatKm(500)}`);
    expectPoint(b.position, [3.5, 0]);
  });

  it("puts labels halfway along each route when fully revealed (clear of the end pin on short routes)", () => {
    const labels = routeLabels(result(), 1);
    expectPoint(labels[0]?.position, [1, 0]);
    expectPoint(labels[1]?.position, [3, 0]);
  });

  it("clamps reveal above 1", () => {
    const labels = routeLabels(result(), 2);
    expectPoint(labels[0]?.position, [1, 0]);
    expectPoint(labels[1]?.position, [3, 0]);
  });

  it("spreads labels of routes sharing a meeting point apart from it and each other", () => {
    const r = result();
    const meeting: LonLat = [r.meeting.lon, r.meeting.lat];
    const [a, b] = routeLabels(r, 1);
    if (!a || !b) throw new Error("expected two labels");
    expect(a.position).not.toEqual(b.position);
    expect(a.position).not.toEqual(meeting);
    expect(b.position).not.toEqual(meeting);
  });

  it("falls back to the meeting point for an empty path", () => {
    const r = result({ friends: [friend({ path: [] })] });
    expect(routeLabels(r, 1)[0]?.position).toEqual([2, 0]);
  });

  it("returns no labels when reveal is 0 or less", () => {
    expect(routeLabels(result(), 0)).toEqual([]);
    expect(routeLabels(result(), -0.5)).toEqual([]);
  });
});

describe("meetingTitle", () => {
  const place = {
    place_id: 1,
    name: "大安森林公園",
    category: "公園",
    lon: 2,
    lat: 0,
    distance_m: 10,
  };

  it("prefers the chosen shop name over a nearby place", () => {
    const r = result({ nearby_places: [place] });
    r.meeting = { ...r.meeting, name: "紅鍋" };
    expect(meetingTitle(r)).toBe("紅鍋");
  });

  it("never names the meeting point after a nearby place", () => {
    expect(meetingTitle(result({ nearby_places: [place] }))).toBe("臺北市 大安區");
  });

  it("falls back to county + district", () => {
    expect(meetingTitle(result())).toBe("臺北市 大安區");
  });

  it("uses county alone when district is missing", () => {
    const r = result();
    r.meeting = { ...r.meeting, district: null };
    expect(meetingTitle(r)).toBe("臺北市");
  });

  it("falls back to 集合點 when there is no place or location", () => {
    const r = result();
    r.meeting = { ...r.meeting, county: null, district: null };
    expect(meetingTitle(r)).toBe("集合點");
  });
});

describe("routeBounds", () => {
  it("covers every friend's whole route and the meeting point", () => {
    const r = result({
      friends: [
        friend({ path: [[0, 1], [2, 0]] }),
        friend({ friend_id: "b", path: [[4, -1], [2, 0]] }),
      ],
    });
    expect(routeBounds(r)).toEqual([0, -1, 4, 1]);
  });

  it("is just the meeting point when no friend has a path", () => {
    expect(routeBounds(result({ friends: [] }))).toEqual([2, 0, 2, 0]);
  });
});