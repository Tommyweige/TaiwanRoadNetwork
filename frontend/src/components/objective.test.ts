import { describe, expect, it } from "vitest";
import {
  OBJECTIVE_LABEL,
  effectiveMeetingObjective,
  showObjectivePicker,
  TWO_FRIEND_OBJECTIVE_NOTE,
} from "./objective";

describe("effectiveMeetingObjective", () => {
  it("uses minimax for two friends regardless of the picker", () => {
    expect(effectiveMeetingObjective(2, "min_sum")).toBe("minimax");
    expect(effectiveMeetingObjective(2, "minimax")).toBe("minimax");
  });

  it("keeps the chosen objective for three or more", () => {
    expect(effectiveMeetingObjective(3, "min_sum")).toBe("min_sum");
    expect(effectiveMeetingObjective(10, "minimax")).toBe("minimax");
  });
});

describe("showObjectivePicker", () => {
  it("is hidden for two friends", () => {
    expect(showObjectivePicker(2)).toBe(false);
    expect(TWO_FRIEND_OBJECTIVE_NOTE).toContain("省時");
    expect(TWO_FRIEND_OBJECTIVE_NOTE).toContain("公平");
  });

  it("is shown for three or more", () => {
    expect(showObjectivePicker(3)).toBe(true);
  });
});

describe("OBJECTIVE_LABEL", () => {
  it("uses the renamed mode titles", () => {
    expect(OBJECTIVE_LABEL.min_sum).toBe("省時");
    expect(OBJECTIVE_LABEL.minimax).toBe("公平");
  });
});