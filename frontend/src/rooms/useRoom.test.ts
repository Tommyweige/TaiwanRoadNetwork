// @vitest-environment jsdom

import { renderHook, act } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { sessionReducer, initialSession } from "../components/session";
import type { MapRun } from "../map/MapView";
import { saveRoomTab } from "./roomSession";
import { useRoom } from "./useRoom";

class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  private listeners = new Map<string, Set<(event: { data?: unknown }) => void>>();
  sent: string[] = [];

  constructor() {
    FakeSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: { data?: unknown }) => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
    if (type === "open") {
      queueMicrotask(() => {
        this.readyState = 1;
        listener({});
      });
    }
  }

  removeEventListener(type: string, listener: (event: { data?: unknown }) => void) {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close() {
    this.readyState = 3;
    for (const listener of this.listeners.get("close") ?? []) listener({});
  }

  serverMessage(payload: unknown) {
    for (const listener of this.listeners.get("message") ?? []) {
      listener({ data: JSON.stringify(payload) });
    }
  }
}

beforeEach(() => {
  FakeSocket.instances = [];
  vi.stubGlobal(
    "WebSocket",
    vi.fn(function WebSocket() {
      return new FakeSocket();
    }),
  );
  vi.stubGlobal("history", {
    pushState: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useRoom", () => {
  it("auto-joins from /r/<code> on first load", async () => {
    let state = initialSession<MapRun>();
    const dispatch = (action: Parameters<typeof sessionReducer<MapRun>>[1]) => {
      state = sessionReducer(state, action);
    };
    renderHook(() => useRoom(dispatch, state.room.code, state.room.selfId, () => ({ lng: 121.5, lat: 25 }), "1234"));

    await vi.waitFor(() => expect(FakeSocket.instances.length).toBe(1));
    const socket = FakeSocket.instances[0]!;
    await vi.waitFor(() => expect(socket.sent.some((line) => line.includes('"op":"join"'))).toBe(true));
    expect(JSON.parse(socket.sent[0]!)).toMatchObject({ op: "join", code: "1234" });

    act(() => {
      socket.serverMessage({
        op: "room",
        code: "1234",
        self_id: "f1",
        friends: [{ id: "f1", slot: 0, name: "朋友A", color: "#00E5FF", lng: 121.5, lat: 25 }],
      });
    });

    expect(history.pushState).toHaveBeenCalledWith(null, "", "/r/1234");
    expect(state.room.code).toBe("1234");
    expect(state.room.selfId).toBe("f1");
  });

  it("rejoins with the saved password after refresh", async () => {
    saveRoomTab({ code: "1234", password: "sekrit", name: "Tommy" });
    let state = initialSession<MapRun>();
    const dispatch = (action: Parameters<typeof sessionReducer<MapRun>>[1]) => {
      state = sessionReducer(state, action);
    };
    renderHook(() => useRoom(dispatch, state.room.code, state.room.selfId, () => ({ lng: 121.5, lat: 25 }), "1234"));

    await vi.waitFor(() => expect(FakeSocket.instances.length).toBe(1));
    const socket = FakeSocket.instances[0]!;
    await vi.waitFor(() => expect(socket.sent.length).toBeGreaterThan(0));
    expect(JSON.parse(socket.sent[0]!)).toMatchObject({ op: "join", code: "1234", password: "sekrit", name: "Tommy" });
  });
});