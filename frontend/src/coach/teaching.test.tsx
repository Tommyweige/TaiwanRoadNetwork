// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CoachTarget, TeachingEntry, TeachingNote, TeachingProvider, useTeachableDisabled } from "./Teaching";
import { LESSONS } from "./lessons";

const coachCss = readFileSync(join(process.cwd(), "src/coach/coach.css"), "utf8");

function SolveButton({ onSolve }: { onSolve: () => void }) {
  const disabled = useTeachableDisabled(true);
  return (
    <button type="button" disabled={disabled} onClick={onSolve}>
      找集合點
    </button>
  );
}

function Harness() {
  const [clicks, setClicks] = useState(0);
  const [solves, setSolves] = useState(0);
  return (
    <TeachingProvider>
      <TeachingEntry />
      <CoachTarget id="map">
        <div>
          <button type="button" onClick={() => setClicks((n) => n + 1)}>
            地圖
          </button>
          <CoachTarget id="zoom">
            <button type="button" onClick={() => setClicks((n) => n + 1)}>
              放大
            </button>
          </CoachTarget>
        </div>
      </CoachTarget>
      <CoachTarget id="solve">
        <SolveButton onSolve={() => setSolves((n) => n + 1)} />
      </CoachTarget>
      <TeachingNote />
      <p>地圖點了 {clicks} 次</p>
      <p>計算了 {solves} 次</p>
    </TeachingProvider>
  );
}

describe("teaching", () => {
  it("talks about 集合點 and 道路距離, not the words the glossary avoids", () => {
    const text = Object.values(LESSONS)
      .map((lesson) => `${lesson.title}\n${lesson.body}`)
      .join("\n");
    expect(text).toContain("集合點");
    expect(text).toContain("道路距離");
    expect(text).toContain("朋友");
    expect(text).toContain("路口");
    for (const avoided of ["會合點", "直線距離", "玩家", "參與者", "最佳地點"]) {
      expect(text).not.toContain(avoided);
    }
  });

  afterEach(cleanup);

  it("stays closed until 用法 is opened, and a click still runs the control", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByRole("button", { name: "用法" })).toBeTruthy();
    expect(screen.queryByText("點一個控制，看它怎麼用")).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "地圖" }));
    expect(screen.getByText("地圖點了 1 次")).toBeTruthy();
  });

  it("plays the map animation instead of using the control, then restores it", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "用法" }));
    expect(screen.getByRole("button", { name: "關閉用法" })).toBeTruthy();
    expect(screen.getByText("點一個控制，看它怎麼用")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "地圖" }));
    expect(screen.getByText("地圖點了 0 次")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();

    const note = screen.getByRole("note", { name: "在地圖上放位置" });
    expect(note.textContent).toContain(LESSONS.map.body);
    const demo = screen.getByRole("img", { name: "用法動畫：在地圖上放位置" });
    const pin = screen.getByText("朋友");
    expect(demo.contains(pin)).toBe(true);
    expect(pin.className).toContain("coach-pin");
    expect(coachCss).toMatch(/\.coach-pin\s*\{[\s\S]*?coach-drop/);
    expect(coachCss).toContain("@keyframes coach-drop");

    await user.click(screen.getByRole("button", { name: "知道了" }));
    expect(screen.queryByRole("note", { name: "在地圖上放位置" })).toBeNull();
    expect(screen.getByText("點一個控制，看它怎麼用")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "放大" }));
    expect(screen.getByRole("note", { name: "縮放地圖" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "用法動畫：縮放地圖" }).textContent).toContain("放大");
    expect(screen.getByText("地圖點了 0 次")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "關閉用法" }));
    expect(screen.queryByText("點一個控制，看它怎麼用")).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();

    await user.click(screen.getByRole("button", { name: "地圖" }));
    expect(screen.getByText("地圖點了 1 次")).toBeTruthy();
  });

  it("explains a disabled control without running it", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByRole("button", { name: "找集合點" })).toHaveProperty("disabled", true);

    await user.click(screen.getByRole("button", { name: "用法" }));
    await user.click(screen.getByRole("button", { name: "找集合點" }));

    expect(screen.getByText("計算了 0 次")).toBeTruthy();
    expect(screen.getByRole("note", { name: "找集合點" }).textContent).toContain("至少兩位朋友");
    expect(screen.getByRole("img", { name: "用法動畫：找集合點" })).toBeTruthy();
  });
});
