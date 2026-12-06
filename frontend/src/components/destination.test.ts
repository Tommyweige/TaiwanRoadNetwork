import { describe, expect, it } from "vitest";
import {
  DESTINATION_COLOR,
  DESTINATION_FIRST_HINT,
  DESTINATION_ID,
  DESTINATION_NAME,
  destinationMarker,
  destinationName,
  fixedSummary,
  isDestinationId,
  toFixedSolveRequest,
} from "./destination";
import type { Destination } from "./destination";
import type { Friend } from "./friends";
import type { SolveOk } from "../types/api";

const DEST: Destination = { lng: 121.56, lat: 25.03 };

const FRIENDS: Friend[] = [
  { id: "friend-1", slot: 0, name: "朋友A", color: "#00E5FF", lng: 121.5, lat: 25.0 },
  { id: "friend-2", slot: 1, name: "朋友B", color: "#FF2BD6", lng: 121.6, lat: 25.1 },
];

function fixedResult(over: Partial<SolveOk> = {}): SolveOk {
  return {
    status: "ok",
    run_id: "run-1",
    objective: "fixed",
    region_bbox: [121, 24, 122, 26],
    meeting: { node_id: -3, lon: 121.56, lat: 25.03, county: "臺北市", district: "信義區" },
    total_distance_m: 12345,
    max_distance_m: 8000,
    tie_note: "",
    friends: [],
    nearby_places: [],
    notes: [],
    ...over,
  };
}

describe("constants", () => {
  it("has the fixed id, colour, name and hint", () => {
    expect(DESTINATION_ID).toBe("destination");
    expect(DESTINATION_COLOR).toBe("#FF383C");
    expect(DESTINATION_NAME).toBe("目的地");
    expect(DESTINATION_FIRST_HINT).toBe("先在地圖上點一下放目的地，再點其他位置加入出發的人。");
  });
});

describe("destinationMarker", () => {
  it("is empty when there is no destination", () => {
    expect(destinationMarker(null)).toEqual([]);
  });

  it("is one marker at the destination", () => {
    expect(destinationMarker(DEST)).toEqual([
      { id: DESTINATION_ID, slot: 0, name: DESTINATION_NAME, color: DESTINATION_COLOR, lng: 121.56, lat: 25.03 },
    ]);
  });

  it("uses a stored place name", () => {
    expect(destinationMarker({ lng: 121.56, lat: 25.03, name: "台北101" })).toEqual([
      { id: DESTINATION_ID, slot: 0, name: "台北101", color: DESTINATION_COLOR, lng: 121.56, lat: 25.03 },
    ]);
  });
});

describe("destinationName", () => {
  it("uses the stored name, or 目的地 when there is none", () => {
    expect(destinationName(null)).toBe("目的地");
    expect(destinationName({ lng: 121.56, lat: 25.03 })).toBe("目的地");
    expect(destinationName({ lng: 121.56, lat: 25.03, name: "台北101" })).toBe("台北101");
  });
});

describe("isDestinationId", () => {
  it("is true only for the destination id", () => {
    expect(isDestinationId(DESTINATION_ID)).toBe(true);
    expect(isDestinationId("friend-1")).toBe(false);
    expect(isDestinationId("")).toBe(false);
  });
});

describe("toFixedSolveRequest", () => {
  it("is null without a destination", () => {
    expect(toFixedSolveRequest(FRIENDS, null)).toBeNull();
  });

  it("is null without friends", () => {
    expect(toFixedSolveRequest([], DEST)).toBeNull();
  });

  it("carries the friends, min_sum and the destination", () => {
    expect(toFixedSolveRequest(FRIENDS, DEST)).toEqual({
      friends: [
        { friend_id: "friend-1", name: "朋友A", lat: 25.0, lng: 121.5, color: "#00E5FF" },
        { friend_id: "friend-2", name: "朋友B", lat: 25.1, lng: 121.6, color: "#FF2BD6" },
      ],
      objective: "min_sum",
      destination: { lat: 25.03, lng: 121.56 },
    });
  });

  it("works with a single friend", () => {
    const req = toFixedSolveRequest([FRIENDS[0] as Friend], DEST);
    expect(req?.friends).toHaveLength(1);
    expect(req?.destination).toEqual({ lat: 25.03, lng: 121.56 });
  });
});

describe("fixedSummary", () => {
  it("counts the people and gives the total distance, without guessing a place name", () => {
    const res = fixedResult({
      nearby_places: [{ place_id: 1, name: "台北101", category: "地標", lon: 121.56, lat: 25.03, distance_m: 10 }],
    });
    expect(fixedSummary(res)).toBe(`目的地 · ${res.friends.length} 人 · 總距離 12.35 公里`);
  });
});