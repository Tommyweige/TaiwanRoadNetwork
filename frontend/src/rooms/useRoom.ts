import { useCallback, useEffect, useRef, useState } from "react";
import type { TravelMode } from "../types/api";
import type { SessionAction } from "../components/session";
import { RoomConnection } from "./connection";
import {
  isMissingRoomError,
  pushHomePath,
  pushRoomPath,
  ROOM_PATH_INVALID,
  roomShareUrl,
  type RoomPathCode,
} from "./roomLink";
import {
  announceSeatTakeover,
  clearRoomTab,
  forgetSeat,
  listenSeatTakeover,
  loadRoomTab,
  newSeatToken,
  rememberSeat,
  saveRoomTab,
  storedSeat,
  type RoomTabState,
} from "./roomSession";
import { forgetRoomSolve } from "./roomSolveStorage";
import { onTaiwanIsland } from "../map/island";
import {
  ROOM_CODE_MESSAGE,
  ROOM_DISCONNECTED,
  ROOM_RECONNECTING,
  ROOM_SERVER_DOWN,
  normalizeRoomCode,
  roomSocketUrl,
  type RoomLocationMode,
  type RoomHello,
} from "./protocol";

export interface RoomPanelModel {
  code: string | null;
  selfId: string | null;
  hostId: string | null;
  isHost: boolean;
  locationMode: RoomLocationMode;
  phase: "idle" | "connecting" | "in";
  error: string | null;
  /** Invalid `/r/...` URL shape before any socket attempt. */
  linkError: string | null;
  pathCode: string | null;
  shareUrl: string | null;
  preferOpen: boolean;
  needsHomeLink: boolean;
  /** Bumped when chrome asks to expand the room form. */
  openNonce: number;
  roomExpired: boolean;
  /** The socket dropped and we are rejoining the same seat. Friends and results stay. */
  reconnecting: boolean;
  /** Shown while `reconnecting`. */
  reconnectMessage: string | null;
  onStartNewRoom: () => void;
  onCreate: (name: string, password: string, locationMode?: RoomLocationMode) => void;
  onSetLocationMode: (mode: RoomLocationMode) => void;
  onJoin: (code: string, password: string, name: string) => void;
  onLeave: () => void;
  onCopy: (url: string) => Promise<boolean>;
  onGoHome: () => void;
}

export interface RoomApi {
  panel: RoomPanelModel;
  requestOpenRoom: () => void;
  moveIfSelf: (id: string, lng: number, lat: number) => void;
  /** Commits self position to the room server (search / drag end). */
  commitSelfPosition: (lng: number, lat: number) => void;
  renameIfSelf: (id: string, name: string) => void;
  setModeIfSelf: (id: string, mode: TravelMode) => void;
}

/** Waits before each rejoin after an unexpected drop. The last delay repeats. */
export const ROOM_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 8000, 8000] as const;
/**
 * How long to keep rejoining before giving up. Just under the room program's
 * RESUME_GRACE_S (15s), so an F5 refresh resumes cleanly while closed tabs vanish fast.
 */
export const ROOM_RETRY_WINDOW_MS = 12_000;
/** A rejoin that has not answered by then counts as failed. */
export const ROOM_ATTEMPT_TIMEOUT_MS = 8000;
/** How often an idle room socket checks that the server still answers. */
export const ROOM_PING_MS = 20_000;
/** No message for this long (while this tab's timers ran on time) means the line is dead. */
export const ROOM_SILENT_MS = 65_000;
/** A timer that fires this late means the tab was busy or asleep: do not judge the line on it. */
const LATE_TIMER_MS = 3000;

/**
 * Opens the room socket only when someone creates or joins.
 * Not being in a room leaves the single-player meeting flow untouched.
 */
export function useRoom<R>(
  dispatch: (action: SessionAction<R>) => void,
  code: string | null,
  selfId: string | null,
  center: () => { lng: number; lat: number },
  pathFromUrl: RoomPathCode,
  hostId: string | null = null,
  locationMode: RoomLocationMode = "free",
): RoomApi {
  const pathCode = pathFromUrl === "invalid" || pathFromUrl === null ? null : pathFromUrl;
  const [linkError, setLinkError] = useState<string | null>(pathFromUrl === "invalid" ? ROOM_PATH_INVALID : null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openNonce, setOpenNonce] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const selfIdRef = useRef(selfId);
  selfIdRef.current = selfId;
  const centerRef = useRef(center);
  centerRef.current = center;
  const connRef = useRef<RoomConnection | null>(null);
  const generation = useRef(0);
  const autoJoinDone = useRef(false);
  const pendingCreds = useRef<{ password: string; name: string } | null>(null);
  /** Next index into ROOM_RETRY_DELAYS_MS, or null when not reconnecting. */
  const retryIndex = useRef<number | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Wall clock of the first drop in the current reconnect, or null. */
  const dropStartedAt = useRef<number | null>(null);
  /** Wall clock of the last message from the room program. */
  const lastAlive = useRef(0);

  const clearTimers = useCallback(() => {
    if (retryTimer.current !== null) clearTimeout(retryTimer.current);
    if (attemptTimer.current !== null) clearTimeout(attemptTimer.current);
    retryTimer.current = null;
    attemptTimer.current = null;
  }, []);

  const stopRetrying = useCallback(() => {
    clearTimers();
    retryIndex.current = null;
    dropStartedAt.current = null;
    setReconnecting(false);
  }, [clearTimers]);

  const rememberSelfPoint = useCallback((lng: number, lat: number) => {
    const tab = loadRoomTab();
    if (tab === null || !onTaiwanIsland(lng, lat)) return;
    saveRoomTab({ ...tab, lng, lat });
  }, []);

  const joinHello = useCallback((code: string, name: string, password: string): RoomHello & { code: string } => {
    const tab = loadRoomTab();
    const hello: RoomHello & { code: string } = { code, name, password };
    if (
      tab?.code === code &&
      tab.lng !== undefined &&
      tab.lat !== undefined &&
      onTaiwanIsland(tab.lng, tab.lat)
    ) {
      hello.lng = tab.lng;
      hello.lat = tab.lat;
    }
    if (tab?.code === code && tab.resume !== undefined) hello.resume = tab.resume;
    return hello;
  }, []);

  const tabFromCreds = (code: string, creds: { password: string; name: string }): RoomTabState => ({
    code,
    password: creds.password,
    name: creds.name,
  });

  useEffect(() => {
    return () => {
      generation.current += 1;
      clearTimers();
      connRef.current?.close();
      connRef.current = null;
      // StrictMode remounts in dev: let the /r/<code> auto-join run again.
      autoJoinDone.current = false;
    };
  }, [clearTimers]);

  // A broken `/r/...` link: the callout explains it, and the address goes back home.
  useEffect(() => {
    if (pathFromUrl === "invalid") pushHomePath();
  }, [pathFromUrl]);

  const onGoHome = useCallback(() => {
    setLinkError(null);
    setError(null);
    pushHomePath();
  }, []);

  const onStartNewRoom = useCallback(() => {
    setError(null);
    setLinkError(null);
    clearRoomTab();
    autoJoinDone.current = false;
    pushHomePath();
    setOpenNonce((value) => value + 1);
  }, []);

  /** Out of retries, or the room said no: back to playing alone. */
  const giveUp = useCallback(
    (message: string) => {
      stopRetrying();
      connRef.current = null;
      selfIdRef.current = null;
      dispatchRef.current({ type: "roomLeft" });
      setError(message);
      setConnecting(false);
      pushHomePath();
    },
    [stopRetrying],
  );

  // Assigned below; begin() and the retry loop call each other.
  const scheduleRetryRef = useRef<() => void>(() => {});

  const begin = useCallback((hello: (conn: RoomConnection) => void, resuming = false) => {
    const current = ++generation.current;
    clearTimers();
    if (!resuming) {
      retryIndex.current = null;
      setReconnecting(false);
    }
    setConnecting(true);
    setError(null);
    connRef.current?.close();
    let socket: WebSocket;
    try {
      socket = new WebSocket(roomSocketUrl(window.location));
    } catch {
      if (resuming) {
        scheduleRetryRef.current();
        return;
      }
      setConnecting(false);
      setError(ROOM_SERVER_DOWN);
      return;
    }
    let failed = false;
    let leftOnPurpose = false;
    let answered = false;
    const conn = new RoomConnection(socket, {
      onAlive: () => {
        if (current === generation.current) lastAlive.current = Date.now();
      },
      onRoom: (message) => {
        if (current !== generation.current) return;
        answered = true;
        if (attemptTimer.current !== null) clearTimeout(attemptTimer.current);
        attemptTimer.current = null;
        const sameSeat = selfIdRef.current === message.selfId;
        selfIdRef.current = message.selfId;
        retryIndex.current = null;
        dropStartedAt.current = null;
        setReconnecting(false);
        setConnecting(false);
        setError(null);
        setLinkError(null);
        const creds = pendingCreds.current ?? loadRoomTab();
        const prior = loadRoomTab();
        const self = message.friends.find((friend) => friend.id === message.selfId);
        saveRoomTab({
          code: message.code,
          password: creds?.password ?? "",
          name: creds?.name ?? "",
          ...(self !== undefined && self.placed !== false ? { lng: self.lng, lat: self.lat } : prior?.lng !== undefined ? { lng: prior.lng, lat: prior.lat } : {}),
          ...(message.resume !== undefined ? { resume: message.resume } : {}),
        });
        if (message.resume !== undefined) rememberSeat(message.code, message.resume);
        pendingCreds.current = null;
        pushRoomPath(message.code);
        if (resuming && sameSeat) {
          // Same seat back: keep the meeting run and this browser's pin.
          dispatchRef.current({
            type: "roomFriends",
            friends: message.friends,
            hostId: message.hostId,
            locationMode: message.locationMode,
          });
          return;
        }
        if (resuming) {
          // The old seat had expired: a new one, but the friends, name and results stay.
          dispatchRef.current({ type: "roomReseated", selfId: message.selfId, friends: message.friends });
          return;
        }
        dispatchRef.current({
          type: "roomEntered",
          code: message.code,
          selfId: message.selfId,
          friends: message.friends,
          hostId: message.hostId,
          locationMode: message.locationMode,
        });
      },
      onFriends: (message) => {
        if (current !== generation.current) return;
        const selfId = selfIdRef.current;
        if (selfId !== null) {
          const self = message.friends.find((friend) => friend.id === selfId);
          if (self !== undefined && self.placed !== false) rememberSelfPoint(self.lng, self.lat);
        }
        dispatchRef.current({
          type: "roomFriends",
          friends: message.friends,
          hostId: message.hostId,
          locationMode: message.locationMode,
        });
      },
      onError: (message) => {
        if (current !== generation.current) return;
        if (resuming && !answered) {
          // The room is gone, the password changed, or it is full.
          failed = true;
          conn.close();
          giveUp(message);
          return;
        }
        failed = true;
        setError(message);
        if (selfIdRef.current === null) {
          setConnecting(false);
          conn.close();
        }
      },
      onLeft: () => {
        if (current !== generation.current) return;
        leftOnPurpose = true;
        selfIdRef.current = null;
        dispatchRef.current({ type: "roomLeft" });
        setConnecting(false);
        pushHomePath();
        conn.close();
      },
      onClose: () => {
        if (current !== generation.current) return;
        if (connRef.current === conn) connRef.current = null;
        if (leftOnPurpose || failed) {
          setConnecting(false);
          return;
        }
        if (selfIdRef.current !== null) {
          // Not on purpose: keep friends and results, rejoin the same seat.
          if (!resuming || answered) retryIndex.current = 0;
          scheduleRetryRef.current();
          return;
        }
        setError(ROOM_SERVER_DOWN);
        setConnecting(false);
      },
    });
    connRef.current = conn;
    if (resuming) {
      // A busy tab runs this timer late, maybe before the queued reply: wait once more then.
      const arm = (due: number) => {
        attemptTimer.current = setTimeout(() => {
          attemptTimer.current = null;
          if (current !== generation.current || answered) return;
          if (Date.now() - due > LATE_TIMER_MS) {
            arm(Date.now() + 1000);
            return;
          }
          conn.close();
        }, Math.max(0, due - Date.now()));
      };
      arm(Date.now() + ROOM_ATTEMPT_TIMEOUT_MS);
    }
    hello(conn);
  }, [clearTimers, giveUp, rememberSelfPoint]);

  const attemptResume = useCallback(() => {
    retryTimer.current = null;
    const tab = loadRoomTab();
    if (tab === null) {
      giveUp(ROOM_DISCONNECTED);
      return;
    }
    pendingCreds.current = { password: tab.password, name: tab.name };
    begin((conn) => conn.join(joinHello(tab.code, tab.name, tab.password)), true);
  }, [begin, giveUp, joinHello]);

  useEffect(() => {
    scheduleRetryRef.current = () => {
      const index = retryIndex.current ?? 0;
      dropStartedAt.current ??= Date.now();
      if (Date.now() - dropStartedAt.current > ROOM_RETRY_WINDOW_MS) {
        giveUp(ROOM_DISCONNECTED);
        return;
      }
      retryIndex.current = index + 1;
      connRef.current = null;
      setReconnecting(true);
      setConnecting(false);
      clearTimers();
      const delay = ROOM_RETRY_DELAYS_MS[Math.min(index, ROOM_RETRY_DELAYS_MS.length - 1)];
      retryTimer.current = setTimeout(attemptResume, delay);
    };
  }, [attemptResume, clearTimers, giveUp]);

  // Phones: back online or back in front, retry now instead of waiting out the backoff.
  // Going offline shows 重新連線中… immediately instead of waiting for TCP/ping timeout.
  useEffect(() => {
    const now = () => {
      if (retryTimer.current === null || document.visibilityState === "hidden") return;
      clearTimeout(retryTimer.current);
      attemptResume();
    };
    const onOffline = () => {
      if (selfIdRef.current === null) return;
      setReconnecting(true);
      if (retryTimer.current === null) connRef.current?.close();
    };
    window.addEventListener("online", now);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", now);
    return () => {
      window.removeEventListener("online", now);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", now);
    };
  }, [attemptResume]);

  const onCreate = useCallback(
    (name: string, password: string, initialMode: RoomLocationMode = "free") => {
      pendingCreds.current = { password, name };
      const resume = newSeatToken();
      begin((conn) => conn.create({ name, password, resume, location_mode: initialMode }));
    },
    [begin],
  );

  const onSetLocationMode = useCallback((nextMode: RoomLocationMode) => {
    connRef.current?.setLocationMode(nextMode);
  }, []);

  const onJoin = useCallback(
    (roomCode: string, password: string, name: string) => {
      const normalized = normalizeRoomCode(roomCode);
      if (normalized === null) {
        setError(ROOM_CODE_MESSAGE);
        return;
      }
      pendingCreds.current = { password, name };
      const prior = loadRoomTab();
      const go = (resume: string) => {
        saveRoomTab({
          ...tabFromCreds(normalized, { password, name }),
          ...(prior?.code === normalized && prior.lng !== undefined && prior.lat !== undefined
            ? { lng: prior.lng, lat: prior.lat }
            : {}),
          // This tab's seat token, chosen before the first join so racing rejoins share one seat.
          resume,
        });
        pushRoomPath(normalized);
        begin((conn) => conn.join(joinHello(normalized, name, password)));
      };
      if (prior?.code === normalized && prior.resume !== undefined) {
        go(prior.resume);
        return;
      }
      // Always reuse this browser's seat token for this room and take over any older tab
      // so clicking the link twice never leaves duplicate pins.
      const earlier = storedSeat(normalized);
      if (earlier === null) {
        go(newSeatToken());
        return;
      }
      announceSeatTakeover(earlier);
      go(earlier);
    },
    [begin, joinHello],
  );

  // Yield cleanly when another tab in the same browser takes over this seat.
  useEffect(
    () =>
      listenSeatTakeover(
        (token) => selfIdRef.current !== null && loadRoomTab()?.resume === token,
        () => {
          stopRetrying();
          generation.current += 1;
          connRef.current?.close();
          connRef.current = null;
          selfIdRef.current = null;
          clearRoomTab();
          setConnecting(false);
          setError("你已在另一個分頁開啟這個房間");
          dispatchRef.current({ type: "roomLeft" });
        },
      ),
    [stopRetrying],
  );

  const onLeave = useCallback(() => {
    const conn = connRef.current;
    const wasReconnecting = retryIndex.current !== null;
    stopRetrying();
    const left = loadRoomTab();
    if (left !== null) {
      forgetSeat(left.code);
      forgetRoomSolve(left.code);
    }
    clearRoomTab();
    pushHomePath();
    if (conn === null || wasReconnecting) {
      generation.current += 1;
      conn?.close();
      connRef.current = null;
      selfIdRef.current = null;
      dispatchRef.current({ type: "roomLeft" });
      setConnecting(false);
      return;
    }
    conn.leave();
  }, [stopRetrying]);

  const onCopy = useCallback(async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      return false;
    }
  }, []);

  const moveIfSelf = useCallback((id: string, lng: number, lat: number) => {
    if (selfIdRef.current === null || id !== selfIdRef.current) return;
    connRef.current?.move(lng, lat);
  }, []);

  const commitSelfPosition = useCallback(
    (lng: number, lat: number) => {
      if (selfIdRef.current === null) return;
      rememberSelfPoint(lng, lat);
      connRef.current?.moveNow(lng, lat);
    },
    [rememberSelfPoint],
  );

  const renameIfSelf = useCallback((id: string, name: string) => {
    if (selfIdRef.current === null || id !== selfIdRef.current) return;
    // A rejoin on a new seat (or after a restart) sends this name, so it must not fall back to 朋友A.
    const tab = loadRoomTab();
    if (tab !== null) saveRoomTab({ ...tab, name });
    connRef.current?.rename(name);
  }, []);

  const setModeIfSelf = useCallback((id: string, mode: TravelMode) => {
    if (selfIdRef.current === null || id !== selfIdRef.current) return;
    connRef.current?.setTravelMode(mode);
  }, []);

  // Liveness: a socket that silently died (sleeping tab, dropped proxy) is closed so the retry
  // loop takes the seat back. A timer that ran late means this tab was busy, not the line.
  useEffect(() => {
    if (selfId === null) return;
    lastAlive.current = Date.now();
    let due = Date.now() + ROOM_PING_MS;
    let probe: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      const conn = connRef.current;
      if (conn === null) return;
      if (Date.now() - lastAlive.current > ROOM_SILENT_MS) conn.close();
      else conn.ping();
    };
    const timer = setInterval(() => {
      const late = Date.now() - due > LATE_TIMER_MS;
      due = Date.now() + ROOM_PING_MS;
      if (late) {
        // Give queued messages a chance before judging.
        lastAlive.current = Math.max(lastAlive.current, Date.now() - ROOM_PING_MS);
        connRef.current?.ping();
        return;
      }
      check();
    }, ROOM_PING_MS);
    const onVisible = () => {
      if (document.visibilityState !== "visible" || connRef.current === null) return;
      const asked = Date.now();
      connRef.current.ping();
      if (probe !== null) clearTimeout(probe);
      probe = setTimeout(() => {
        probe = null;
        const late = Date.now() - asked > 8000 + LATE_TIMER_MS;
        if (!late && lastAlive.current < asked) connRef.current?.close();
      }, 8000);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      if (probe !== null) clearTimeout(probe);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [selfId]);

  useEffect(() => {
    if (pathCode === null || autoJoinDone.current || selfId !== null || connecting) return;
    autoJoinDone.current = true;
    const tab = loadRoomTab();
    const password = tab?.code === pathCode ? tab.password : "";
    const name = tab?.code === pathCode ? tab.name : "";
    onJoin(pathCode, password, name);
  }, [pathCode, selfId, connecting, onJoin]);

  const phase = selfId !== null ? "in" : connecting ? "connecting" : "idle";
  const shareUrl = code !== null ? roomShareUrl(window.location.origin, code) : null;
  const preferOpen = linkError !== null || pathCode !== null;
  const roomExpired = error !== null && isMissingRoomError(error);
  const needsHomeLink =
    linkError !== null || (error !== null && (roomExpired || error === ROOM_PATH_INVALID));

  const requestOpenRoom = useCallback(() => {
    setOpenNonce((value) => value + 1);
  }, []);

  return {
    requestOpenRoom,
    panel: {
      code,
      selfId,
      hostId,
      isHost: selfId !== null && hostId === selfId,
      locationMode,
      phase,
      error,
      linkError,
      pathCode,
      shareUrl,
      preferOpen,
      needsHomeLink,
      openNonce,
      roomExpired,
      reconnecting,
      reconnectMessage: reconnecting ? ROOM_RECONNECTING : null,
      onStartNewRoom,
      onCreate,
      onSetLocationMode,
      onJoin,
      onLeave,
      onCopy,
      onGoHome,
    },
    moveIfSelf,
    commitSelfPosition,
    renameIfSelf,
    setModeIfSelf,
  };
}