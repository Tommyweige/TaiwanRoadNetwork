import { useEffect, useRef, useSyncExternalStore } from "react";
import type { TravelMode } from "../types/api";
import type { SessionAction } from "../components/session";
import { type RoomLocationMode } from "./protocol";
import { roomShareUrl, type RoomPathCode } from "./roomLink";
import {
  ROOM_ATTEMPT_TIMEOUT_MS,
  ROOM_PING_MS,
  ROOM_RETRY_DELAYS_MS,
  ROOM_RETRY_WINDOW_MS,
  ROOM_SILENT_MS,
  RoomClient,
} from "./roomClient";

export {
  ROOM_ATTEMPT_TIMEOUT_MS,
  ROOM_PING_MS,
  ROOM_RETRY_DELAYS_MS,
  ROOM_RETRY_WINDOW_MS,
  ROOM_SILENT_MS,
};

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

export interface UseRoomOptions {
  /** Fired on explicit room-panel visibility transitions (open requested, entered, left, expired). */
  onOpenChange?: (open: boolean) => void;
}

/**
 * Thin React binding over the framework-free `RoomClient`.
 * Opens the room socket only when someone creates or joins; not being in a room
 * leaves the single-player meeting flow untouched.
 */
export function useRoom<R>(
  dispatch: (action: SessionAction<R>) => void,
  code: string | null,
  selfId: string | null,
  _center: () => { lng: number; lat: number },
  pathFromUrl: RoomPathCode,
  hostId: string | null = null,
  locationMode: RoomLocationMode = "free",
  options?: UseRoomOptions,
): RoomApi {
  const clientRef = useRef<RoomClient<R> | null>(null);
  if (clientRef.current === null) {
    clientRef.current = new RoomClient<R>({
      pathFromUrl,
      dispatch,
      onOpenChange: options?.onOpenChange,
    });
  }
  const client = clientRef.current;
  client.syncCallbacks({ dispatch, onOpenChange: options?.onOpenChange });

  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);

  useEffect(() => {
    client.start();
    return () => client.dispose();
  }, [client]);

  const phase = selfId !== null ? "in" : snapshot.connecting ? "connecting" : "idle";
  const shareUrl =
    code !== null ? (typeof window === "undefined" ? null : roomShareUrl(window.location.origin, code)) : null;

  return {
    requestOpenRoom: client.requestOpenRoom,
    panel: {
      code,
      selfId,
      hostId,
      isHost: selfId !== null && hostId === selfId,
      locationMode,
      phase,
      error: snapshot.error,
      linkError: snapshot.linkError,
      pathCode: snapshot.pathCode,
      shareUrl,
      preferOpen: snapshot.preferOpen,
      needsHomeLink: snapshot.needsHomeLink,
      openNonce: snapshot.openNonce,
      roomExpired: snapshot.roomExpired,
      reconnecting: snapshot.reconnecting,
      reconnectMessage: snapshot.reconnectMessage,
      onStartNewRoom: client.startNewRoom,
      onCreate: client.create,
      onSetLocationMode: client.setLocationMode,
      onJoin: client.join,
      onLeave: client.leave,
      onCopy: client.copy,
      onGoHome: client.goHome,
    },
    moveIfSelf: client.moveIfSelf,
    commitSelfPosition: client.commitSelfPosition,
    renameIfSelf: client.renameIfSelf,
    setModeIfSelf: client.setModeIfSelf,
  };
}
