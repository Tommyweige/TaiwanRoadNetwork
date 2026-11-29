import { describe, expect, it } from "vitest";
import { RoomConnection, type RoomSocket } from "./connection";
import type { ServerMessage } from "./protocol";

class FakeSocket implements RoomSocket {
  readyState = 0;
  sent: string[] = [];
  private readonly listeners = new Map<string, Set<(event: { data?: unknown }) => void>>();

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.emit("close", {});
  }

  addEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  open(): void {
    this.readyState = 1;
    this.emit("open", {});
  }

  receive(data: unknown): void {
    this.emit("message", { data: JSON.stringify(data) });
  }

  private emit(type: string, event: { data?: unknown }): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function handlers() {
  return {
    rooms: [] as Extract<ServerMessage, { op: "room" }>[],
    friends: [] as Extract<ServerMessage, { op: "friends" }>[],
    errors: [] as string[],
    left: 0,
    closed: 0,
    onRoom(message: Extract<ServerMessage, { op: "room" }>) {
      this.rooms.push(message);
    },
    onFriends(message: Extract<ServerMessage, { op: "friends" }>) {
      this.friends.push(message);
    },
    onError(message: string) {
      this.errors.push(message);
    },
    onLeft() {
      this.left += 1;
    },
    onClose() {
      this.closed += 1;
    },
  };
}

const friend = { id: "f1", slot: 0, name: "小明", color: "#00E5FF", lng: 121.5, lat: 25 };

describe("RoomConnection", () => {
  it("queues create until the socket opens", () => {
    const socket = new FakeSocket();
    const seen = handlers();
    const conn = new RoomConnection(socket, seen);
    conn.create({ name: "小明", password: "", lng: 121.5, lat: 25 });
    expect(socket.sent).toEqual([]);
    socket.open();
    expect(JSON.parse(socket.sent[0] ?? "{}")).toEqual({ op: "create", name: "小明", password: "", lng: 121.5, lat: 25 });
  });

  it("throttles moves to the latest position", () => {
    const socket = new FakeSocket();
    socket.open();
    const clock = { now: 0, queued: null as (() => void) | null };
    const conn = new RoomConnection(
      socket,
      handlers(),
      50,
      () => clock.now,
      (fn) => {
        clock.queued = fn;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      },
      () => {
        clock.queued = null;
      },
    );
    conn.move(121.5, 25);
    conn.move(121.51, 25.01);
    expect(socket.sent).toHaveLength(1);
    expect(JSON.parse(socket.sent[0] ?? "{}")).toMatchObject({ op: "move", lng: 121.5, lat: 25 });
    clock.now = 50;
    clock.queued?.();
    expect(JSON.parse(socket.sent[1] ?? "{}")).toMatchObject({ op: "move", lng: 121.51, lat: 25.01 });
  });

  it("dispatches room, friend, error, and leave messages", () => {
    const socket = new FakeSocket();
    socket.open();
    const seen = handlers();
    const conn = new RoomConnection(socket, seen);
    expect(conn).toBeInstanceOf(RoomConnection);
    socket.receive({ op: "room", code: "0042", self_id: "f1", friends: [friend] });
    socket.receive({ op: "friends", friends: [friend, { ...friend, id: "f2", slot: 1, name: "小華" }] });
    socket.receive({ op: "error", message: "密碼不對" });
    socket.receive({ op: "left" });
    socket.receive("not-json");
    expect(seen.rooms).toHaveLength(1);
    expect(seen.friends).toHaveLength(1);
    expect(seen.errors).toEqual(["密碼不對"]);
    expect(seen.left).toBe(1);
  });

  it("moveNow sends immediately and cancels a pending throttle", () => {
    const socket = new FakeSocket();
    socket.open();
    const clock = { now: 0, queued: null as (() => void) | null };
    const conn = new RoomConnection(
      socket,
      handlers(),
      50,
      () => clock.now,
      (fn) => {
        clock.queued = fn;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      },
      () => {
        clock.queued = null;
      },
    );
    conn.move(121.5, 25);
    conn.moveNow(121.52, 25.04);
    expect(socket.sent).toHaveLength(2);
    expect(JSON.parse(socket.sent[0] ?? "{}")).toMatchObject({ op: "move", lng: 121.5, lat: 25 });
    expect(JSON.parse(socket.sent[1] ?? "{}")).toMatchObject({ op: "move", lng: 121.52, lat: 25.04 });
    expect(clock.queued).toBeNull();
  });

  it("sends leave without a friend id", () => {
    const socket = new FakeSocket();
    socket.open();
    const conn = new RoomConnection(socket, handlers());
    conn.leave();
    expect(JSON.parse(socket.sent[0] ?? "{}")).toEqual({ op: "leave" });
  });
});
