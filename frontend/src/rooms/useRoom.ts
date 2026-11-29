import { useCallback, useEffect, useRef, useState } from "react";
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
import { clearRoomTab, loadRoomTab, saveRoomTab, type RoomTabState } from "./roomSession";
import { onTaiwanIsland } from "../map/island";
import {
  ROOM_CODE_MESSAGE,
  ROOM_DISCONNECTED,
  ROOM_SERVER_DOWN,
  normalizeRoomCode,
  roomSocketUrl,
  type RoomHello,
} from "./protocol";

export interface RoomPanelModel {
  code: string | null;
  selfId: string | null;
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
  onStartNewRoom: () => void;
  onCreate: (name: string, password: string) => void;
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
}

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
): RoomApi {
  const pathCode = pathFromUrl === "invalid" || pathFromUrl === null ? null : pathFromUrl;
  const [linkError, setLinkError] = useState<string | null>(pathFromUrl === "invalid" ? ROOM_PATH_INVALID : null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openNonce, setOpenNonce] = useState(0);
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
      connRef.current?.close();
      connRef.current = null;
    };
  }, []);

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

  const begin = useCallback((hello: (conn: RoomConnection) => void) => {
    const current = ++generation.current;
    setConnecting(true);
    setError(null);
    connRef.current?.close();
    let socket: WebSocket;
    try {
      socket = new WebSocket(roomSocketUrl(window.location));
    } catch {
      setConnecting(false);
      setError(ROOM_SERVER_DOWN);
      return;
    }
    let failed = false;
    let leftOnPurpose = false;
    const conn = new RoomConnection(socket, {
      onRoom: (message) => {
        if (current !== generation.current) return;
        selfIdRef.current = message.selfId;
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
        });
        pendingCreds.current = null;
        pushRoomPath(message.code);
        dispatchRef.current({
          type: "roomEntered",
          code: message.code,
          selfId: message.selfId,
          friends: message.friends,
        });
      },
      onFriends: (message) => {
        if (current !== generation.current) return;
        const selfId = selfIdRef.current;
        if (selfId !== null) {
          const self = message.friends.find((friend) => friend.id === selfId);
          if (self !== undefined && self.placed !== false) rememberSelfPoint(self.lng, self.lat);
        }
        dispatchRef.current({ type: "roomFriends", friends: message.friends });
      },
      onError: (message) => {
        if (current !== generation.current) return;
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
          selfIdRef.current = null;
          dispatchRef.current({ type: "roomLeft" });
          setError(ROOM_DISCONNECTED);
          pushHomePath();
        } else {
          setError(ROOM_SERVER_DOWN);
        }
        setConnecting(false);
      },
    });
    connRef.current = conn;
    hello(conn);
  }, [rememberSelfPoint]);

  const onCreate = useCallback(
    (name: string, password: string) => {
      pendingCreds.current = { password, name };
      begin((conn) => conn.create({ name, password }));
    },
    [begin],
  );

  const onJoin = useCallback(
    (roomCode: string, password: string, name: string) => {
      const normalized = normalizeRoomCode(roomCode);
      if (normalized === null) {
        setError(ROOM_CODE_MESSAGE);
        return;
      }
      pendingCreds.current = { password, name };
      const prior = loadRoomTab();
      saveRoomTab({
        ...tabFromCreds(normalized, { password, name }),
        ...(prior?.code === normalized && prior.lng !== undefined && prior.lat !== undefined
          ? { lng: prior.lng, lat: prior.lat }
          : {}),
      });
      pushRoomPath(normalized);
      begin((conn) => conn.join(joinHello(normalized, name, password)));
    },
    [begin, joinHello],
  );

  const onLeave = useCallback(() => {
    const conn = connRef.current;
    clearRoomTab();
    pushHomePath();
    if (conn === null) {
      selfIdRef.current = null;
      dispatchRef.current({ type: "roomLeft" });
      setConnecting(false);
      return;
    }
    conn.leave();
  }, []);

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
    connRef.current?.rename(name);
  }, []);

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
      phase,
      error,
      linkError,
      pathCode,
      shareUrl,
      preferOpen,
      needsHomeLink,
      openNonce,
      roomExpired,
      onStartNewRoom,
      onCreate,
      onJoin,
      onLeave,
      onCopy,
      onGoHome,
    },
    moveIfSelf,
    commitSelfPosition,
    renameIfSelf,
  };
}