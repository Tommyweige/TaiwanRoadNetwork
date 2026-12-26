// @vitest-environment jsdom

import { renderHook, act } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { sessionReducer, initialSession } from "../components/session";
import type { MapRun } from "../map/MapView";
import { ROOM_DISCONNECTED, ROOM_RECONNECTING } from "./protocol";
import { loadRoomTab, saveRoomTab } from "./roomSession";
import { ROOM_RETRY_DELAYS_MS, ROOM_RETRY_WINDOW_MS, useRoom } from "./useRoom";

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

const A = { id: "f1", slot: 0, name: "小明", color: "#00E5FF", lng: 121.5, lat: 25 };
const B = { id: "f2", slot: 1, name: "小華", color: "#FF2BD6", lng: 121.6, lat: 25.1 };

function lastSent(socket: FakeSocket): Record<string, unknown> {
  return JSON.parse(socket.sent[socket.sent.length - 1]!) as Record<string, unknown>;
}

/** In a two-friend room with a finished meeting run, then the socket drops on its own. */
async function inRoomThenDrop() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let state = initialSession<MapRun>();
  const dispatch = (action: Parameters<typeof sessionReducer<MapRun>>[1]) => {
    state = sessionReducer(state, action);
  };
  const hook = renderHook(() =>
    useRoom(dispatch, state.room.code, state.room.selfId, () => ({ lng: 121.5, lat: 25 }), null),
  );
  act(() => hook.result.current.panel.onJoin("1234", "pw", "小明"));
  const first = FakeSocket.instances[0]!;
  act(() => {
    first.serverMessage({ op: "room", code: "1234", self_id: "f1", resume: "seat-token", friends: [A, B] });
  });
  hook.rerender();
  const run = { result: { run_id: "r1" } } as unknown as MapRun;
  dispatch({ type: "runStarted", tab: "meeting", token: 7 });
  dispatch({ type: "runSucceeded", tab: "meeting", token: 7, run });
  expect(loadRoomTab()?.resume).toBe("seat-token");
  act(() => first.close());
  hook.rerender();
  return { hook, run, get state() { return state; } };
}

describe("useRoom reconnect", () => {
  it("keeps friends and the result, then rejoins the same seat with the resume token", async () => {
    const ctx = await inRoomThenDrop();
    expect(ctx.hook.result.current.panel.reconnecting).toBe(true);
    expect(ctx.hook.result.current.panel.reconnectMessage).toBe(ROOM_RECONNECTING);
    expect(ctx.hook.result.current.panel.error).toBeNull();
    expect(ctx.state.room.selfId).toBe("f1");
    expect(ctx.state.meeting.friends.map((friend) => friend.id)).toEqual(["f1", "f2"]);
    expect(ctx.state.meeting.run).toBe(ctx.run);
    expect(FakeSocket.instances.length).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ROOM_RETRY_DELAYS_MS[0]);
    });
    expect(FakeSocket.instances.length).toBe(2);
    const second = FakeSocket.instances[1]!;
    expect(lastSent(second)).toMatchObject({ op: "join", code: "1234", password: "pw", name: "小明", resume: "seat-token" });
    act(() => {
      second.serverMessage({ op: "room", code: "1234", self_id: "f1", resume: "seat-token", friends: [A, B] });
    });
    ctx.hook.rerender();
    expect(ctx.hook.result.current.panel.reconnecting).toBe(false);
    expect(ctx.state.room.selfId).toBe("f1");
    expect(ctx.state.meeting.friends).toHaveLength(2);
    expect(ctx.state.meeting.run).toBe(ctx.run);
  });

  it("backs off 1, 2, 4, 8 s, keeps trying, and gives up only after the retry window", async () => {
    const ctx = await inRoomThenDrop();
    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    for (const [index, delay] of ROOM_RETRY_DELAYS_MS.slice(0, 3).entries()) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(delay - 1);
      });
      expect(FakeSocket.instances.length).toBe(index + 1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      clock += delay;
      expect(FakeSocket.instances.length).toBe(index + 2);
      act(() => FakeSocket.instances[index + 1]!.close());
      ctx.hook.rerender();
    }
    // Still within the 12s grace window (1+2+4=7s): keep the friends and the result.
    expect(ctx.hook.result.current.panel.reconnecting).toBe(true);
    expect(ctx.state.room.selfId).toBe("f1");
    const sockets = FakeSocket.instances.length;
    clock += ROOM_RETRY_WINDOW_MS;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(FakeSocket.instances.length).toBe(sockets + 1);
    act(() => FakeSocket.instances[sockets]!.close());
    ctx.hook.rerender();
    expect(ctx.hook.result.current.panel.reconnecting).toBe(false);
    expect(ctx.hook.result.current.panel.error).toBe(ROOM_DISCONNECTED);
    expect(ctx.state.room.selfId).toBeNull();
    now.mockRestore();
  });

  it("a rejoin on a new seat keeps the name, the pin and the result", async () => {
    const ctx = await inRoomThenDrop();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ROOM_RETRY_DELAYS_MS[0]);
    });
    const second = FakeSocket.instances[1]!;
    const seat = { ...A, id: "f9", slot: 2, color: "#A6FF00", name: "小明" };
    act(() => {
      second.serverMessage({ op: "room", code: "1234", self_id: "f9", resume: "seat-token", friends: [B, seat] });
    });
    ctx.hook.rerender();
    expect(ctx.state.room.selfId).toBe("f9");
    expect(ctx.state.meeting.friends.map((friend) => friend.id)).toEqual(["f2", "f9"]);
    expect(ctx.state.meeting.run).toBe(ctx.run);
  });

  it("renaming yourself is remembered for the next rejoin", async () => {
    const ctx = await inRoomThenDrop();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ROOM_RETRY_DELAYS_MS[0]);
    });
    act(() => {
      FakeSocket.instances[1]!.serverMessage({ op: "room", code: "1234", self_id: "f1", resume: "seat-token", friends: [A, B] });
    });
    ctx.hook.rerender();
    act(() => ctx.hook.result.current.renameIfSelf("f1", "小安"));
    expect(loadRoomTab()?.name).toBe("小安");
    act(() => FakeSocket.instances[1]!.close());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ROOM_RETRY_DELAYS_MS[0]);
    });
    expect(lastSent(FakeSocket.instances[2]!)).toMatchObject({ op: "join", name: "小安", resume: "seat-token" });
  });

  it("a hung attempt times out and moves on to the next one", async () => {
    await inRoomThenDrop();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ROOM_RETRY_DELAYS_MS[0]);
    });
    expect(FakeSocket.instances.length).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000 + ROOM_RETRY_DELAYS_MS[1]);
    });
    expect(FakeSocket.instances.length).toBe(3);
  });

  it("stops retrying when the room answers with an error", async () => {
    const ctx = await inRoomThenDrop();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ROOM_RETRY_DELAYS_MS[0]);
    });
    act(() => FakeSocket.instances[1]!.serverMessage({ op: "error", message: "沒有這個房間" }));
    ctx.hook.rerender();
    expect(ctx.hook.result.current.panel.reconnecting).toBe(false);
    expect(ctx.hook.result.current.panel.error).toBe("沒有這個房間");
    expect(ctx.state.room.selfId).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(FakeSocket.instances.length).toBe(2);
  });

  it("leaving while reconnecting cancels the retries", async () => {
    const ctx = await inRoomThenDrop();
    act(() => ctx.hook.result.current.panel.onLeave());
    ctx.hook.rerender();
    expect(ctx.state.room.selfId).toBeNull();
    expect(ctx.hook.result.current.panel.reconnecting).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(FakeSocket.instances.length).toBe(1);
  });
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
    saveRoomTab({ code: "1234", password: "sekrit", name: "Tommy", resume: "seat" });
    let state = initialSession<MapRun>();
    const dispatch = (action: Parameters<typeof sessionReducer<MapRun>>[1]) => {
      state = sessionReducer(state, action);
    };
    renderHook(() => useRoom(dispatch, state.room.code, state.room.selfId, () => ({ lng: 121.5, lat: 25 }), "1234"));

    await vi.waitFor(() => expect(FakeSocket.instances.length).toBe(1));
    const socket = FakeSocket.instances[0]!;
    await vi.waitFor(() => expect(socket.sent.length).toBeGreaterThan(0));
    expect(JSON.parse(socket.sent[0]!)).toMatchObject({ op: "join", code: "1234", password: "sekrit", name: "Tommy", resume: "seat" });
  });
});
describe("useRoom seat token", () => {
  it("picks its own seat token before the first join and before creating", async () => {
    let state = initialSession<MapRun>();
    const dispatch = (action: Parameters<typeof sessionReducer<MapRun>>[1]) => {
      state = sessionReducer(state, action);
    };
    const hook = renderHook(() => useRoom(dispatch, state.room.code, state.room.selfId, () => ({ lng: 121.5, lat: 25 }), null));
    await act(async () => hook.result.current.panel.onJoin("1234", "", "小明"));
    const join = lastSent(FakeSocket.instances[0]!);
    expect(typeof join.resume).toBe("string");
    expect((join.resume as string).length).toBeGreaterThanOrEqual(16);
    await act(async () => hook.result.current.panel.onCreate("小明", ""));
    const create = lastSent(FakeSocket.instances[1]!);
    expect(create).toMatchObject({ op: "create" });
    expect((create.resume as string).length).toBeGreaterThanOrEqual(16);
  });
});

describe("useRoom seat reuse across tabs", () => {
  it("a new tab takes back this browser's earlier seat when no open tab holds it", async () => {
    localStorage.setItem("trn.room-seat.1234", "earlier-seat-token-0123456789");
    let state = initialSession<MapRun>();
    const dispatch = (action: Parameters<typeof sessionReducer<MapRun>>[1]) => {
      state = sessionReducer(state, action);
    };
    const hook = renderHook(() => useRoom(dispatch, state.room.code, state.room.selfId, () => ({ lng: 121.5, lat: 25 }), null));
    await act(async () => {
      hook.result.current.panel.onJoin("1234", "", "");
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(lastSent(FakeSocket.instances[0]!)).toMatchObject({ op: "join", code: "1234", resume: "earlier-seat-token-0123456789" });
  });

  it("reuses and takes over the same seat when another tab in this browser opens the room", async () => {
    localStorage.setItem("trn.room-seat.1234", "held-seat-token-0123456789ab");
    const taken: string[] = [];
    const other = new BroadcastChannel("trn-room-seat");
    other.onmessage = (event: MessageEvent<{ take?: string }>) => {
      if (event.data?.take) taken.push(event.data.take);
    };
    let state = initialSession<MapRun>();
    const dispatch = (action: Parameters<typeof sessionReducer<MapRun>>[1]) => {
      state = sessionReducer(state, action);
    };
    const hook = renderHook(() => useRoom(dispatch, state.room.code, state.room.selfId, () => ({ lng: 121.5, lat: 25 }), null));
    await act(async () => {
      hook.result.current.panel.onJoin("1234", "", "");
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    other.close();
    const join = lastSent(FakeSocket.instances[0]!);
    expect(join.resume).toBe("held-seat-token-0123456789ab");
    expect(taken).toEqual(["held-seat-token-0123456789ab"]);
  });
});
