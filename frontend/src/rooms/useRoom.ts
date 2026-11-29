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
import { ROOM_CODE_MESSAGE, ROOM_DISCONNECTED, ROOM_SERVER_DOWN, normalizeRoomCode, roomSocketUrl } from "./protocol";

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
  onCreate: (name: string, password: string) => void;
  onJoin: (code: string, password: string, name: string) => void;
  onLeave: () => void;
  onCopy: (url: string) => Promise<boolean>;
  onGoHome: () => void;
}

export interface RoomApi {
  panel: RoomPanelModel;
  moveIfSelf: (id: string, lng: number, lat: number) => void;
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
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const selfIdRef = useRef(selfId);
  selfIdRef.current = selfId;
  const centerRef = useRef(center);
  centerRef.current = center;
  const connRef = useRef<RoomConnection | null>(null);
  const generation = useRef(0);
  const autoJoinDone = useRef(false);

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
  }, []);

  const onCreate = useCallback(
    (name: string, password: string) => {
      const point = centerRef.current();
      begin((conn) => conn.create({ name, password, lng: point.lng, lat: point.lat }));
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
      const point = centerRef.current();
      pushRoomPath(normalized);
      begin((conn) => conn.join({ code: normalized, name, password, lng: point.lng, lat: point.lat }));
    },
    [begin],
  );

  const onLeave = useCallback(() => {
    const conn = connRef.current;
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

  const renameIfSelf = useCallback((id: string, name: string) => {
    if (selfIdRef.current === null || id !== selfIdRef.current) return;
    connRef.current?.rename(name);
  }, []);

  useEffect(() => {
    if (pathCode === null || autoJoinDone.current || selfId !== null || connecting) return;
    autoJoinDone.current = true;
    onJoin(pathCode, "", "");
  }, [pathCode, selfId, connecting, onJoin]);

  const phase = selfId !== null ? "in" : connecting ? "connecting" : "idle";
  const shareUrl = code !== null ? roomShareUrl(window.location.origin, code) : null;
  const preferOpen = linkError !== null || pathCode !== null;
  const needsHomeLink =
    linkError !== null || (error !== null && (isMissingRoomError(error) || error === ROOM_PATH_INVALID));

  return {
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
      onCreate,
      onJoin,
      onLeave,
      onCopy,
      onGoHome,
    },
    moveIfSelf,
    renameIfSelf,
  };
}