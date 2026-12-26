// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ROOM_NAMES } from "../rooms/randomName";
import { roomInviteCopyText } from "../rooms/roomLink";
import type { RoomPanelModel } from "../rooms/useRoom";
import RoomPanel from "./RoomPanel";

function room(overrides: Partial<RoomPanelModel> = {}): RoomPanelModel {
  return {
    code: null,
    selfId: null,
    hostId: null,
    isHost: false,
    locationMode: "free",
    phase: "idle",
    error: null,
    linkError: null,
    pathCode: null,
    shareUrl: null,
    preferOpen: false,
    needsHomeLink: false,
    openNonce: 0,
    onCreate: vi.fn(),
    onSetLocationMode: vi.fn(),
    onJoin: vi.fn(),
    onLeave: vi.fn(),
    onCopy: vi.fn().mockResolvedValue(true),
    onGoHome: vi.fn(),
    roomExpired: false,
    reconnecting: false,
    reconnectMessage: null,
    onStartNewRoom: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(cleanup);

describe("RoomPanel", () => {
  it("stays collapsed until one click, and another click closes it", async () => {
    const user = userEvent.setup();
    render(<RoomPanel room={room()} />);

    const toggle = screen.getByRole("button", { name: "一起看地圖" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById("room-panel-body")?.hasAttribute("hidden")).toBe(true);
    expect(screen.queryByRole("button", { name: "開房間" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "你的名字" })).toBeNull();

    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("你的名字")).toBeTruthy();
    expect(screen.getByLabelText("密碼（可不填）")).toBeTruthy();
    expect(screen.getByLabelText("房間代碼")).toBeTruthy();
    expect(screen.getByRole("button", { name: "開房間" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "加入房間" })).toBeTruthy();

    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "開房間" })).toBeNull();
  });

  it("remembers the open state for this browser session", async () => {
    const user = userEvent.setup();
    const model = room();
    const first = render(<RoomPanel room={model} />);
    await user.click(screen.getByRole("button", { name: "一起看地圖" }));
    first.unmount();

    render(<RoomPanel room={model} />);
    expect(screen.getByRole("button", { name: "一起看地圖" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "開房間" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "一起看地圖" }));
    cleanup();
    render(<RoomPanel room={model} />);
    expect(screen.getByRole("button", { name: "一起看地圖" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "開房間" })).toBeNull();
  });

  it("prefills a random default name and lets users shuffle to a different one", async () => {
    const user = userEvent.setup();
    const model = room();
    render(<RoomPanel room={model} />);
    await user.click(screen.getByRole("button", { name: "一起看地圖" }));

    const input = screen.getByLabelText("你的名字") as HTMLInputElement;
    const first = input.value;
    expect(DEFAULT_ROOM_NAMES).toContain(first);

    await user.click(screen.getByRole("button", { name: "換一個名字" }));
    const second = input.value;
    expect(DEFAULT_ROOM_NAMES).toContain(second);
    expect(second).not.toBe(first);

    await user.click(screen.getByRole("button", { name: "開房間" }));
    expect(model.onCreate).toHaveBeenCalledWith(second, "", "free");
  });

  it("keeps the name, password, and room code across collapse, and still creates or joins", async () => {
    const user = userEvent.setup();
    const model = room();
    render(<RoomPanel room={model} />);
    await user.click(screen.getByRole("button", { name: "一起看地圖" }));

    const nameInput = screen.getByLabelText("你的名字");
    await user.clear(nameInput);
    await user.type(nameInput, "小明");
    await user.type(screen.getByLabelText("密碼（可不填）"), "secret");
    const code = screen.getByLabelText("房間代碼");
    // Never a dead tap: a short code still reaches onJoin, which answers with a message.
    expect((screen.getByRole("button", { name: "加入房間" }) as HTMLButtonElement).disabled).toBe(false);
    await user.type(code, "12ab42");
    expect((code as HTMLInputElement).value).toBe("1242");

    await user.click(screen.getByRole("button", { name: "一起看地圖" }));
    await user.click(screen.getByRole("button", { name: "一起看地圖" }));
    expect((screen.getByLabelText("你的名字") as HTMLInputElement).value).toBe("小明");
    expect((screen.getByLabelText("密碼（可不填）") as HTMLInputElement).value).toBe("secret");

    await user.click(screen.getByRole("button", { name: "開房間" }));
    expect(model.onCreate).toHaveBeenCalledWith("小明", "secret", "free");
    await user.click(screen.getByRole("button", { name: "加入房間" }));
    expect(model.onJoin).toHaveBeenCalledWith("1242", "secret", "小明");
  });

  it("joins from the keyboard's Go key and passes a short code on so the user gets a message", async () => {
    const user = userEvent.setup();
    const model = room();
    render(<RoomPanel room={model} />);
    await user.click(screen.getByRole("button", { name: "一起看地圖" }));

    const defaultName = (screen.getByLabelText("你的名字") as HTMLInputElement).value;
    expect(DEFAULT_ROOM_NAMES).toContain(defaultName);

    await user.type(screen.getByLabelText("房間代碼"), "12");
    await user.click(screen.getByRole("button", { name: "加入房間" }));
    expect(model.onJoin).toHaveBeenLastCalledWith("12", "", defaultName);

    await user.type(screen.getByLabelText("房間代碼"), "34{Enter}");
    expect(model.onJoin).toHaveBeenLastCalledWith("1234", "", defaultName);
  });

  it("normalizes full-width digits typed on mobile IME keyboards", async () => {
    const user = userEvent.setup();
    const model = room();
    render(<RoomPanel room={model} />);
    await user.click(screen.getByRole("button", { name: "一起看地圖" }));

    const defaultName = (screen.getByLabelText("你的名字") as HTMLInputElement).value;
    const input = screen.getByLabelText("房間代碼") as HTMLInputElement;
    await user.type(input, "１２３４");
    expect(input.value).toBe("1234");
    await user.click(screen.getByRole("button", { name: "加入房間" }));
    expect(model.onJoin).toHaveBeenLastCalledWith("1234", "", defaultName);
  });

  it("collapses an open room the same way, and copy and leave still run", async () => {
    const user = userEvent.setup();
    const model = room({
      code: "0042",
      selfId: "me",
      phase: "in",
      shareUrl: "https://meet.tommypan.com/r/0042",
    });
    render(<RoomPanel room={model} />);

    const toggle = screen.getByRole("button", { name: "房間 0042" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "離開房間" })).toBeNull();

    await user.click(toggle);
    expect(
      screen.getByText(
        "你只能移動自己的朋友。其他人的位置會即時更新。按「找集合點」只會顯示在你自己的畫面，不會覆蓋別人的結果。",
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "複製連結" }));
    expect(model.onCopy).toHaveBeenCalledWith(
      roomInviteCopyText("http://localhost:3000", "0042"),
    );
    expect(await screen.findByRole("button", { name: "已複製" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "離開房間" }));
    expect(model.onLeave).toHaveBeenCalledTimes(1);

    await user.click(toggle);
    expect(screen.queryByRole("button", { name: "離開房間" })).toBeNull();
  });

  it("leaves a bad room URL to the callout at the top of the panel", () => {
    const model = room({
      linkError: "這個房間連結不正確。",
      needsHomeLink: true,
      preferOpen: true,
    });
    render(<RoomPanel room={model} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders body directly without a duplicate toggle when embedded, and wires the close button", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<RoomPanel room={room()} embedded onClose={onClose} />);

    expect(screen.queryByRole("button", { name: "一起看地圖" })).toBeNull();
    expect(screen.getByRole("heading", { name: "一起看地圖" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "開房間" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "加入房間" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "關閉「一起看地圖」" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows room code in embedded header when already in a room", () => {
    const model = room({
      code: "0042",
      selfId: "me",
      phase: "in",
      shareUrl: "https://meet.tommypan.com/r/0042",
    });
    render(<RoomPanel room={model} embedded onClose={vi.fn()} />);

    expect(screen.getByRole("heading", { name: /房間 0042/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "複製連結" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "離開房間" })).toBeTruthy();
  });
});
