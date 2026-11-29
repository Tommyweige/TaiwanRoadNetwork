import { describe, expect, it } from "vitest";
import { matchKey, toTaiwan } from "./chinese";

describe("toTaiwan", () => {
  it("folds simplified characters and 台 to Taiwan Traditional", () => {
    expect(toTaiwan("台北")).toBe("臺北");
    expect(toTaiwan("臺北")).toBe("臺北");
    expect(toTaiwan("国父纪念馆")).toBe("國父紀念館");
    expect(toTaiwan("龙山寺")).toBe("龍山寺");
    expect(toTaiwan("捷运")).toBe("捷運");
  });

  it("folds mainland place words to the Taiwan name", () => {
    expect(toTaiwan("地铁")).toBe("捷運");
    expect(toTaiwan("地鐵")).toBe("捷運");
    expect(toTaiwan("捷運")).toBe("捷運");
    expect(toTaiwan("地铁市政府")).toBe("捷運市政府");
    expect(toTaiwan("公交车")).toBe("公車");
    expect(toTaiwan("出租车")).toBe("計程車");
    expect(toTaiwan("小区")).toBe("社區");
    expect(toTaiwan("社區")).toBe("社區");
    expect(toTaiwan("立交桥")).toBe("交流道");
  });
});

describe("matchKey", () => {
  it("treats simplified and traditional input as the same place", () => {
    expect(matchKey("台北")).toBe(matchKey("臺北"));
    expect(matchKey("地铁")).toBe(matchKey("捷運"));
    expect(matchKey("7-ELEVEN")).toBe(matchKey("7-eleven"));
  });
});
