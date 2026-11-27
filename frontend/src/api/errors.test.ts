import { describe, expect, it } from "vitest";
import {
  ApiError,
  NETWORK_MESSAGE,
  UNEXPECTED_MESSAGE,
  httpErrorMessage,
  runErrorMessage,
  solveFailureMessage,
} from "./errors";

describe("runErrorMessage", () => {
  it("passes an ApiError's message through", () => {
    expect(runErrorMessage(new ApiError("路網資料尚未載入"))).toBe("路網資料尚未載入");
  });

  it("hides a plain Error's text behind the fixed Chinese message", () => {
    expect(runErrorMessage(new Error("bad magic"))).toBe(UNEXPECTED_MESSAGE);
  });

  it("hides a TypeError behind the fixed Chinese message", () => {
    expect(runErrorMessage(new TypeError("x is undefined"))).toBe(UNEXPECTED_MESSAGE);
  });

  it("uses the fixed Chinese message for non-Error values", () => {
    expect(runErrorMessage("oops")).toBe(UNEXPECTED_MESSAGE);
    expect(runErrorMessage(undefined)).toBe(UNEXPECTED_MESSAGE);
  });

  it("has the fixed Chinese text", () => {
    expect(UNEXPECTED_MESSAGE).toBe("資料讀取失敗，請重新整理頁面後再試一次");
  });
});

describe("httpErrorMessage", () => {
  it("shows the server detail on 503", () => {
    expect(httpErrorMessage(503, { detail: "道路資料尚未載入" })).toBe("道路資料尚未載入");
  });

  it("treats a response without a JSON body as the backend being unreachable", () => {
    expect(httpErrorMessage(500, null)).toBe(NETWORK_MESSAGE);
    expect(httpErrorMessage(502, "x")).toBe(NETWORK_MESSAGE);
  });

  it("gives a generic message for 422 with structured detail", () => {
    expect(httpErrorMessage(422, { detail: [{ msg: "field required" }] })).toBe("輸入資料有誤");
  });

  it("uses a string detail for any status", () => {
    expect(httpErrorMessage(400, { detail: "壞了" })).toBe("壞了");
  });

  it("falls back to the status code", () => {
    expect(httpErrorMessage(500, { foo: 1 })).toBe("後端發生錯誤（HTTP 500）");
  });

  it("has the Chinese network message", () => {
    expect(NETWORK_MESSAGE).toBe("無法連線到後端，請確認後端已啟動");
  });
});

describe("solveFailureMessage", () => {
  it("uses the server message for snap_failed and unreachable", () => {
    expect(solveFailureMessage({ status: "snap_failed", friends: [], message: "太遠" })).toBe("太遠");
    expect(solveFailureMessage({ status: "unreachable", friend_ids: ["a"], message: "到不了" })).toBe("到不了");
  });
});
