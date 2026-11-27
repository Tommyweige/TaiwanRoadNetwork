import { describe, expect, it } from "vitest";
import { NETWORK_MESSAGE, httpErrorMessage, solveFailureMessage } from "./errors";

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
