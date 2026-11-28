import { describe, expect, it } from "vitest";
import { enterAction, nextPointHint, normalizeQuery, placeFriendName, resultLabel } from "./search";

describe("resultLabel", () => {
  it("shows the address in full-width brackets after the name", () => {
    expect(resultLabel({ name: "台北車站", address: "臺北市中正區", lat: 25.0478, lng: 121.517 })).toBe(
      "台北車站（臺北市中正區）",
    );
  });

  it("shows only the name when there is no address", () => {
    expect(resultLabel({ name: "台北101", address: "", lat: 25.034, lng: 121.5645 })).toBe("台北101");
  });
});

describe("normalizeQuery", () => {
  it("trims and collapses inner whitespace", () => {
    expect(normalizeQuery("  台北市   信義區\t松高路 ")).toBe("台北市 信義區 松高路");
  });

  it("returns null for blank text", () => {
    expect(normalizeQuery("")).toBeNull();
    expect(normalizeQuery("   \n ")).toBeNull();
  });

  it("accepts 100 characters but not 101", () => {
    expect(normalizeQuery("路".repeat(100))).toBe("路".repeat(100));
    expect(normalizeQuery("路".repeat(101))).toBeNull();
  });
});

describe("nextPointHint", () => {
  const empty = { hasDestination: false, hasSource: false, hasTarget: false, friendCount: 0 };

  it("meeting mode adds a friend until there are 10", () => {
    expect(nextPointHint("meeting", empty)).toBe("加入朋友");
    expect(nextPointHint("meeting", { ...empty, friendCount: 9 })).toBe("加入朋友");
    expect(nextPointHint("meeting", { ...empty, friendCount: 10 })).toBe("人數已滿（10 位）");
  });

  it("fixed mode places the destination first, then adds people until there are 10", () => {
    expect(nextPointHint("fixed", empty)).toBe("放為目的地");
    expect(nextPointHint("fixed", { ...empty, friendCount: 10 })).toBe("放為目的地");
    expect(nextPointHint("fixed", { ...empty, hasDestination: true })).toBe("加入出發的人");
    expect(nextPointHint("fixed", { ...empty, hasDestination: true, friendCount: 10 })).toBe("人數已滿（10 位）");
  });

  it("route mode sets the start, then the end, then says a pick replaces the end", () => {
    expect(nextPointHint("route", empty)).toBe("設為起點");
    expect(nextPointHint("route", { ...empty, hasTarget: true })).toBe("設為起點");
    expect(nextPointHint("route", { ...empty, hasSource: true })).toBe("設為終點");
    expect(nextPointHint("route", { ...empty, hasSource: true, hasTarget: true })).toBe("換成終點");
  });
});

describe("enterAction", () => {
  it("searches when the result list is not showing", () => {
    expect(enterAction(false, "台北車站", "台北車站")).toBe("search");
  });

  it("picks the first result when the list is showing and the text is the same query", () => {
    expect(enterAction(true, "台北車站", "台北車站")).toBe("pickFirst");
    expect(enterAction(true, "  台北車站  ", "台北車站")).toBe("pickFirst");
  });

  it("searches when the list is showing but the text was edited", () => {
    expect(enterAction(true, "台北101", "台北車站")).toBe("search");
  });

  it("searches when there is no query that produced the list", () => {
    expect(enterAction(true, "台北車站", null)).toBe("search");
  });
});

describe("placeFriendName", () => {
  it("keeps names of up to 20 characters", () => {
    expect(placeFriendName("台北車站")).toBe("台北車站");
    expect(placeFriendName("站".repeat(20))).toBe("站".repeat(20));
  });

  it("cuts longer names to 20 characters", () => {
    expect(placeFriendName("國立臺灣大學醫學院附設醫院急診部門診大樓旁停車場")).toBe("國立臺灣大學醫學院附設醫院急診部門診大樓");
  });
});
