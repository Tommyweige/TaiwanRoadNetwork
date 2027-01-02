import type { TravelMode } from "../types/api";
import {
  ROOM_MOVE_INTERVAL_MS,
  parseServerMessage,
  type RoomHello,
  type RoomLocationMode,
  type ServerMessage,
} from "./protocol";

export interface RoomSocket {
  readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void;
  removeEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data?: unknown }) => void): void;
}

/** Seam for opening room sockets: real WebSocket in production, in-memory fake in tests. */
export interface RoomSocketAdapter {
  connect(url: string): RoomSocket;
}

export function createWebSocketAdapter(): RoomSocketAdapter {
  return {
    connect(url: string): RoomSocket {
      return new WebSocket(url) as unknown as RoomSocket;
    },
  };
}

const OPEN = 1;

export interface RoomHandlers {
  onRoom: (message: Extract<ServerMessage, { op: "room" }>) => void;
  onFriends: (message: Extract<ServerMessage, { op: "friends" }>) => void;
  onError: (message: string) => void;
  onLeft: () => void;
  onClose: () => void;
  /** Any message from the server, pongs included. Feeds the liveness check. */
  onAlive?: () => void;
}

type Timer = ReturnType<typeof setTimeout>;

/** One socket. Move sends are throttled to the latest position. Messages wait until the socket is open. */
export class RoomConnection {
  private readonly queue: string[] = [];
  private pendingMove: { lng: number; lat: number } | null = null;
  private lastSent = Number.NEGATIVE_INFINITY;
  private timer: Timer | null = null;
  private readonly onSocket: (event: { data?: unknown }) => void;

  constructor(
    private readonly socket: RoomSocket,
    private readonly handlers: RoomHandlers,
    private readonly intervalMs = ROOM_MOVE_INTERVAL_MS,
    private readonly now: () => number = Date.now,
    private readonly schedule: (fn: () => void, ms: number) => Timer = (fn, ms) => setTimeout(fn, ms),
    private readonly cancel: (timer: Timer) => void = (timer) => clearTimeout(timer),
  ) {
    this.onSocket = (event) => this.onMessage(event);
    socket.addEventListener("open", () => this.flushQueue());
    socket.addEventListener("message", this.onSocket);
    socket.addEventListener("close", () => this.handlers.onClose());
  }

  create(hello: RoomHello): void {
    this.send({ op: "create", ...hello });
  }

  join(hello: RoomHello & { code: string }): void {
    this.send({ op: "join", ...hello });
  }

  /** Leading send, then the latest point once the interval has passed. */
  move(lng: number, lat: number): void {
    this.pendingMove = { lng, lat };
    if (this.timer !== null) return;
    const wait = this.lastSent + this.intervalMs - this.now();
    if (wait <= 0) {
      this.flushMove();
      return;
    }
    this.timer = this.schedule(() => {
      this.timer = null;
      this.flushMove();
    }, wait);
  }

  /** Send the final position immediately (drag end, search pick). */
  moveNow(lng: number, lat: number): void {
    if (this.timer !== null) {
      this.cancel(this.timer);
      this.timer = null;
    }
    this.pendingMove = { lng, lat };
    this.flushMove();
  }

  rename(name: string): void {
    this.send({ op: "rename", name });
  }

  setLocationMode(mode: RoomLocationMode): void {
    this.send({ op: "set_mode", location_mode: mode });
  }

  setTravelMode(mode: TravelMode): void {
    this.send({ op: "set_travel_mode", mode });
  }

  leave(): void {
    this.send({ op: "leave" });
  }

  /** Ask the server for a pong; only sent while open (a queued ping proves nothing). */
  ping(): void {
    if (this.socket.readyState === OPEN) this.socket.send(JSON.stringify({ op: "ping" }));
  }

  close(): void {
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
    this.socket.close();
  }

  private flushMove(): void {
    const point = this.pendingMove;
    if (point === null) return;
    this.pendingMove = null;
    this.lastSent = this.now();
    this.send({ op: "move", lng: point.lng, lat: point.lat });
  }

  private flushQueue(): void {
    const waiting = this.queue.splice(0);
    for (const data of waiting) this.socket.send(data);
  }

  private send(payload: object): void {
    const data = JSON.stringify(payload);
    if (this.socket.readyState === OPEN) this.socket.send(data);
    else this.queue.push(data);
  }

  private onMessage(event: { data?: unknown }): void {
    let value: unknown = event.data;
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {
        return;
      }
    }
    const message = parseServerMessage(value);
    if (message === null) return;
    this.handlers.onAlive?.();
    if (message.op === "pong") return;
    if (message.op === "room") this.handlers.onRoom(message);
    else if (message.op === "friends") this.handlers.onFriends(message);
    else if (message.op === "error") this.handlers.onError(message.message);
    else this.handlers.onLeft();
  }
}
