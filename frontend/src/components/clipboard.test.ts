// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyToClipboard } from "./clipboard";

describe("copyToClipboard", () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, "execCommand");

  afterEach(() => {
    if (originalClipboard) {
      Object.defineProperty(navigator, "clipboard", originalClipboard);
    } else {
      Reflect.deleteProperty(navigator, "clipboard");
    }
    if (originalExecCommand) {
      Object.defineProperty(document, "execCommand", originalExecCommand);
    } else {
      Reflect.deleteProperty(document, "execCommand");
    }
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("uses navigator.clipboard.writeText when available and resolves true", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", {
      value: execCommand,
      configurable: true,
    });

    await expect(copyToClipboard("https://meet.tw/room/1234")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://meet.tw/room/1234");
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("falls back to textarea + execCommand('copy') when writeText rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("insecure origin"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    let copiedValue = "";
    const execCommand = vi.fn((cmd: string) => {
      if (cmd !== "copy") return false;
      const area = document.querySelector("textarea");
      copiedValue = area?.value ?? "";
      return true;
    });
    Object.defineProperty(document, "execCommand", {
      value: execCommand,
      configurable: true,
    });

    await expect(copyToClipboard("集合點連結")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("集合點連結");
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(copiedValue).toBe("集合點連結");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("returns false when both writeText and execCommand fail", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const execCommand = vi.fn(() => false);
    Object.defineProperty(document, "execCommand", {
      value: execCommand,
      configurable: true,
    });

    await expect(copyToClipboard("fail")).resolves.toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });
});
