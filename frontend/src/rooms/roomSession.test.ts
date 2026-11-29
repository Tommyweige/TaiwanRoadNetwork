// @vitest-environment jsdom

import { describe, expect, it, beforeEach } from "vitest";
import { clearRoomTab, loadRoomTab, saveRoomTab } from "./roomSession";

beforeEach(() => {
  sessionStorage.clear();
});

describe("roomSession", () => {
  it("round-trips code, password, name, and last self position for this tab", () => {
    saveRoomTab({ code: "1234", password: "secret", name: "Tommy", lng: 121.5, lat: 25.02 });
    expect(loadRoomTab()).toEqual({ code: "1234", password: "secret", name: "Tommy", lng: 121.5, lat: 25.02 });
    clearRoomTab();
    expect(loadRoomTab()).toBeNull();
  });
});