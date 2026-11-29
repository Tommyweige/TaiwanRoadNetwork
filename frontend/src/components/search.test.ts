import { describe, expect, it } from "vitest";
import {
  defaultTarget,
  enterAction,
  nextPointHint,
  nextSuggestionIndex,
  normalizeQuery,
  placeFriendName,
  resultLabel,
  suggestionCenter,
  suggestionSubtitle,
  targetChoices,
  targetLabel,
  targetPlaceholder,
} from "./search";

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

describe("defaultTarget", () => {
  const empty = { hasDestination: false, hasSource: false, hasTarget: false, friendCount: 0 };
  const full = { hasDestination: true, hasSource: true, hasTarget: true, friendCount: 10 };

  it("is a friend in meeting mode for every point state", () => {
    expect(defaultTarget("meeting", empty)).toBe("friend");
    expect(defaultTarget("meeting", full)).toBe("friend");
  });

  it("is the destination in fixed mode until one exists, then a person", () => {
    expect(defaultTarget("fixed", empty)).toBe("destination");
    expect(defaultTarget("fixed", { ...empty, friendCount: 10 })).toBe("destination");
    expect(defaultTarget("fixed", { ...empty, hasDestination: true })).toBe("person");
    expect(defaultTarget("fixed", { ...full, hasSource: false, hasTarget: false })).toBe("person");
  });

  it("is the start in route mode until one exists, then the end", () => {
    expect(defaultTarget("route", empty)).toBe("source");
    expect(defaultTarget("route", { ...empty, hasTarget: true })).toBe("source");
    expect(defaultTarget("route", { ...empty, hasSource: true })).toBe("target");
    expect(defaultTarget("route", { ...empty, hasSource: true, hasTarget: true })).toBe("target");
  });
});

describe("targetChoices", () => {
  it("offers one target in meeting mode and both ends in the other modes", () => {
    expect(targetChoices("meeting")).toEqual(["friend"]);
    expect(targetChoices("fixed")).toEqual(["destination", "person"]);
    expect(targetChoices("route")).toEqual(["source", "target"]);
  });
});

describe("targetLabel", () => {
  it("names each target", () => {
    expect(targetLabel("friend")).toBe("加為朋友");
    expect(targetLabel("destination")).toBe("目的地");
    expect(targetLabel("person")).toBe("出發的人");
    expect(targetLabel("source")).toBe("起點");
    expect(targetLabel("target")).toBe("終點");
  });
});

describe("targetPlaceholder", () => {
  it("tells the user what the search will place", () => {
    expect(targetPlaceholder("friend")).toBe("搜尋朋友的位置，例如 台北車站");
    expect(targetPlaceholder("destination")).toBe("搜尋目的地，例如 台北車站");
    expect(targetPlaceholder("person")).toBe("搜尋出發的人在哪，例如 台北車站");
    expect(targetPlaceholder("source")).toBe("搜尋起點，例如 台北車站");
    expect(targetPlaceholder("target")).toBe("搜尋終點，例如 台北車站");
  });
});

describe("nextPointHint", () => {
  const empty = { hasDestination: false, hasSource: false, hasTarget: false, friendCount: 0 };

  it("places a destination, or replaces the one already there", () => {
    expect(nextPointHint("destination", empty)).toBe("放為目的地");
    expect(nextPointHint("destination", { ...empty, hasDestination: true })).toBe("換成這個目的地");
  });

  it("sets a start or replaces it", () => {
    expect(nextPointHint("source", empty)).toBe("設為起點");
    expect(nextPointHint("source", { ...empty, hasSource: true })).toBe("換成起點");
  });

  it("sets an end or replaces it", () => {
    expect(nextPointHint("target", empty)).toBe("設為終點");
    expect(nextPointHint("target", { ...empty, hasTarget: true })).toBe("換成終點");
  });

  it("adds a friend until there are 10", () => {
    expect(nextPointHint("friend", empty)).toBe("加入朋友");
    expect(nextPointHint("friend", { ...empty, friendCount: 9 })).toBe("加入朋友");
    expect(nextPointHint("friend", { ...empty, friendCount: 10 })).toBe("人數已滿（10 位）");
  });

  it("adds a person until there are 10", () => {
    expect(nextPointHint("person", empty)).toBe("加入出發的人");
    expect(nextPointHint("person", { ...empty, friendCount: 9 })).toBe("加入出發的人");
    expect(nextPointHint("person", { ...empty, friendCount: 10 })).toBe("人數已滿（10 位）");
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

describe("suggestionCenter", () => {
  it("is Taiwan's centre when the map has no viewbox", () => {
    expect(suggestionCenter(null)).toEqual([120.96, 23.7]);
  });

  it("is the midpoint of a viewbox", () => {
    expect(suggestionCenter([120, 22, 122, 24])).toEqual([121, 23]);
    expect(suggestionCenter([121.56, 25.03, 121.58, 25.05])).toEqual([121.57, 25.04]);
  });
});

describe("suggestionSubtitle", () => {
  it("joins the category and the district", () => {
    expect(suggestionSubtitle({ category: "景點", district: "信義區", county: "臺北市" })).toBe("景點 · 信義區");
  });

  it("uses the county when there is no district", () => {
    expect(suggestionSubtitle({ category: "咖啡店", district: null, county: "臺北市" })).toBe("咖啡店 · 臺北市");
  });

  it("leaves out a missing category or a missing place", () => {
    expect(suggestionSubtitle({ category: "景點", district: null, county: null })).toBe("景點");
    expect(suggestionSubtitle({ category: "", district: "信義區", county: "臺北市" })).toBe("信義區");
    expect(suggestionSubtitle({ category: "", district: null, county: null })).toBe("");
  });
});

describe("nextSuggestionIndex", () => {
  it("starts at the first suggestion on ArrowDown and the last on ArrowUp", () => {
    expect(nextSuggestionIndex(null, 3, "ArrowDown")).toBe(0);
    expect(nextSuggestionIndex(null, 3, "ArrowUp")).toBe(2);
  });

  it("moves one step and wraps at both ends", () => {
    expect(nextSuggestionIndex(0, 3, "ArrowDown")).toBe(1);
    expect(nextSuggestionIndex(2, 3, "ArrowUp")).toBe(1);
    expect(nextSuggestionIndex(2, 3, "ArrowDown")).toBe(0);
    expect(nextSuggestionIndex(0, 3, "ArrowUp")).toBe(2);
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
