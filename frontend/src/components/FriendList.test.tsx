// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Friend } from "./friends";
import FriendList from "./FriendList";
import { LONG_PRESS_MS } from "./longPress";

const mine: Friend = { id: "me", slot: 0, name: "小明", color: "#00E5FF", lng: 121.5, lat: 25 };
const theirs: Friend = { id: "you", slot: 1, name: "小華", color: "#FF2BD6", lng: 121.6, lat: 25.1 };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FriendList", () => {
  it("lets every row be renamed and removed when you are not in a room", () => {
    render(<FriendList friends={[mine, theirs]} onRename={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "移除 小明" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "移除 小華" })).toBeTruthy();
  });

  it("in a room, only your name can be edited and nobody can be removed", () => {
    const onRename = vi.fn();
    render(<FriendList friends={[mine, theirs]} onRename={onRename} onRemove={vi.fn()} ownFriendId="me" />);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByText("小華")).toBeTruthy();
    expect(screen.getByText("你")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /移除/ })).toBeNull();
  });

  it("in a room, a friend whose browser dropped shows 離線中", () => {
    render(
      <FriendList friends={[mine, { ...theirs, online: false }]} onRename={vi.fn()} onRemove={vi.fn()} ownFriendId="me" />,
    );
    expect(screen.getByText("離線中")).toBeTruthy();
  });

  it("supports inline name editing, compact × remove button, and row warnings", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    const onRemove = vi.fn();
    render(
      <FriendList
        friends={[mine, theirs]}
        onRename={onRename}
        onRemove={onRemove}
        warnings={{ you: "位置不在路邊" }}
      />,
    );

    const removeBtn = screen.getByRole("button", { name: "移除 小明" });
    expect(removeBtn.getAttribute("title")).toBe("移除");
    await user.click(removeBtn);
    expect(onRemove).toHaveBeenCalledWith("me");

    const inputs = screen.getAllByRole("textbox");
    await user.type(inputs[0]!, "2");
    expect(onRename).toHaveBeenCalledWith("me", "小明2");

    const flaggedRow = screen.getByRole("img", { name: "位置不在路邊" }).closest("li");
    expect(flaggedRow?.classList.contains("has-warning")).toBe(true);
  });

  it("shows 請按定位 in GPS-only rooms and opens the friend menu from the more button", async () => {
    const user = userEvent.setup();
    const onOpenMenu = vi.fn();
    render(
      <FriendList
        friends={[{ ...mine, placed: false }, theirs]}
        onRename={vi.fn()}
        onRemove={vi.fn()}
        ownFriendId="me"
        gpsOnly
        onOpenMenu={onOpenMenu}
      />,
    );
    expect(screen.getByText("請按定位")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "小明 的更多操作" }));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onOpenMenu.mock.calls[0]?.[0]).toBe("me");
  });

  it("opens the friend menu after long press, blurs input, and ignores button presses", () => {
    vi.useFakeTimers();
    const onOpenMenu = vi.fn();
    render(
      <FriendList
        friends={[mine]}
        onRename={vi.fn()}
        onRemove={vi.fn()}
        onOpenMenu={onOpenMenu}
      />,
    );

    const input = screen.getByRole("textbox");
    input.focus();
    const blurSpy = vi.spyOn(input, "blur");
    fireEvent.touchStart(input, { touches: [{ clientX: 50, clientY: 60 }] });
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(onOpenMenu).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(blurSpy).toHaveBeenCalledTimes(1);
    expect(onOpenMenu).toHaveBeenCalledWith("me", { x: 50, y: 60 });

    onOpenMenu.mockClear();
    const removeBtn = screen.getByRole("button", { name: "移除 小明" });
    fireEvent.touchStart(removeBtn, { touches: [{ clientX: 10, clientY: 20 }] });
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(onOpenMenu).not.toHaveBeenCalled();
  });
});
