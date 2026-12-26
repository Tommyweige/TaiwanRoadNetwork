import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Dices, X } from "lucide-react";
import { scrollBehavior } from "../map/motion";
import { pickRandomRoomName } from "../rooms/randomName";
import { ROOM_LINK_HOME_LABEL, roomInviteCopyText } from "../rooms/roomLink";
import type { RoomPanelModel } from "../rooms/useRoom";

/** Survives inspector remounts for this tab. Closed until someone opens it. */
const OPEN_KEY = "trn.room-panel-open";

function readOpen(): boolean {
  try {
    return sessionStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeOpen(open: boolean): void {
  try {
    sessionStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    // Private mode can block storage. The click still toggles this mount.
  }
}

/** Keeps up to four digits, turning full-width IME digits into ASCII first. */
function digitsOnly(text: string): string {
  return text
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\D/g, "")
    .slice(0, 4);
}

/** Create or join a shared map room. The form stays collapsed until one click opens it (unless embedded in a popover/sheet). */
export default function RoomPanel({
  room,
  embedded = false,
  onClose,
}: {
  room: RoomPanelModel;
  embedded?: boolean;
  onClose?: () => void;
}) {
  const nameInputId = useId();
  const [name, setName] = useState(() => pickRandomRoomName());
  const [password, setPassword] = useState("");
  const [createMode, setCreateMode] = useState<"free" | "gps">("free");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const [open, setOpen] = useState(() => embedded || readOpen() || room.preferOpen);
  const [code, setCode] = useState(() => room.pathCode ?? "");
  const busy = room.phase === "connecting";
  const inRoom = room.selfId !== null && room.code !== null;
  const prevInRoom = useRef(inRoom);
  useEffect(() => {
    if (embedded) return;
    // Entering a room from the form collapses the bottom section so only the top room badge shows 複製連結.
    if (!prevInRoom.current && inRoom) {
      setOpen(false);
      writeOpen(false);
    }
    prevInRoom.current = inRoom;
  }, [embedded, inRoom]);
  // A dead room or a bad link has the callout at the top of the panel instead.
  const banner = room.linkError !== null || room.roomExpired ? null : room.needsHomeLink ? room.error : null;

  const sectionRef = useRef<HTMLElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (embedded) return;
    if (room.openNonce > 0) {
      setOpen(true);
      writeOpen(true);
      // Asked for from elsewhere (加入或開房間): bring the form into view once the phone sheet has risen.
      const timer = setTimeout(() => sectionRef.current?.scrollIntoView?.({ block: "end", behavior: scrollBehavior() }), 380);
      return () => clearTimeout(timer);
    }
  }, [embedded, room.openNonce]);

  useEffect(() => {
    if ((embedded || open) && room.error && !room.needsHomeLink) {
      errorRef.current?.scrollIntoView?.({ block: "nearest", behavior: scrollBehavior() });
    }
  }, [embedded, open, room.error, room.needsHomeLink]);

  function toggle() {
    setOpen((value) => {
      const next = !value;
      writeOpen(next);
      return next;
    });
  }

  const body = (
    <div id={embedded ? undefined : "room-panel-body"} className="room-panel__body" hidden={embedded ? false : !open}>
      {busy && !room.reconnecting && (
        <p className="room-connecting" role="status">
          連線中…
        </p>
      )}
      {room.reconnectMessage && (
        <p className="room-connecting" role="status">
          {room.reconnectMessage}
        </p>
      )}
      {inRoom ? (
        <>
          <p className="hint">
            {room.locationMode === "gps"
              ? "此房間為「僅限 GPS 定位」模式，請按「用我的位置」放置自己的點。"
              : "你只能移動自己的朋友。其他人的位置會即時更新。按「找集合點」只會顯示在你自己的畫面，不會覆蓋別人的結果。"}
          </p>
          <div className="room-mode-row">
            <span className="room-mode-label">位置模式</span>
            {room.isHost ? (
              <div className="room-mode-seg" role="group" aria-label="房間位置模式">
                <button
                  type="button"
                  aria-pressed={room.locationMode === "free"}
                  onClick={() => room.onSetLocationMode("free")}
                >
                  自由拖曳
                </button>
                <button
                  type="button"
                  aria-pressed={room.locationMode === "gps"}
                  onClick={() => room.onSetLocationMode("gps")}
                >
                  僅限 GPS
                </button>
              </div>
            ) : (
              <span className="room-mode-pill">
                {room.locationMode === "gps" ? "僅限 GPS" : "自由拖曳"}
              </span>
            )}
          </div>
          <div className="room-actions">
            <button
              type="button"
              onClick={() => {
                const url =
                  room.shareUrl && room.code
                    ? roomInviteCopyText(window.location.origin, room.code)
                    : room.shareUrl ?? room.code ?? "";
                void room.onCopy(url).then((ok) => {
                  setCopied(ok);
                  setCopyFailed(!ok);
                });
              }}
            >
              {copied ? "已複製" : "複製連結"}
            </button>
            <button type="button" onClick={room.onLeave}>
              離開房間
            </button>
          </div>
          {copyFailed && room.shareUrl && (
            <p className="warn" role="status">
              請自己選取連結：<span className="room-code">{room.shareUrl}</span>
            </p>
          )}
        </>
      ) : (
        <>
          <p className="hint">開一個 4 位數房間，或加入朋友的房間。免登入、不長期留存定位紀錄；只有加入房間時位置才會暫時同步給同房成員，離線後自動清除，12 小時後房間過期。</p>
          <div className="room-field">
            <label htmlFor={nameInputId}>你的名字</label>
            <div className="room-name-row">
              <input
                id={nameInputId}
                value={name}
                maxLength={20}
                placeholder="例如：小明"
                onChange={(event) => setName(event.target.value)}
              />
              <button
                type="button"
                className="room-name-shuffle"
                aria-label="換一個名字"
                title="隨機換一個名字"
                onClick={() => setName((prev) => pickRandomRoomName(prev))}
              >
                <Dices size={16} aria-hidden />
              </button>
            </div>
          </div>
          <label>
            密碼（可不填）
            <input
              type="password"
              value={password}
              maxLength={64}
              placeholder="選填，留空則知道代碼即可加入"
              autoComplete="off"
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <div className="room-mode-row">
            <span className="room-mode-label">位置模式（房主可隨時切換）</span>
            <div className="room-mode-seg" role="group" aria-label="位置模式">
              <button
                type="button"
                aria-pressed={createMode === "free"}
                onClick={() => setCreateMode("free")}
              >
                自由拖曳
              </button>
              <button
                type="button"
                aria-pressed={createMode === "gps"}
                onClick={() => setCreateMode("gps")}
              >
                僅限 GPS
              </button>
            </div>
          </div>
          {createMode === "gps" && (
            <p className="hint room-mode-hint">同房成員只能按「用我的位置」定位，不能手動點地圖或拖曳。</p>
          )}
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => room.onCreate(name, password, createMode)}
          >
            {busy ? "連線中…" : "開房間"}
          </button>
          <div className="room-divider" aria-hidden="true">
            <span>或</span>
          </div>
          {/* A form, so the keyboard's Go key joins too. The button is never silently disabled:
              a short code gets a message instead of a dead tap. */}
          <form
            className="room-join"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) room.onJoin(code, password, name);
            }}
          >
            <label>
              房間代碼
              <input
                inputMode="numeric"
                autoComplete="off"
                enterKeyHint="go"
                value={code}
                placeholder="4 位數"
                onChange={(event) => setCode(digitsOnly(event.target.value))}
              />
            </label>
            <button type="submit" className={code.length === 4 ? "bordered" : undefined} disabled={busy}>
              {busy ? "連線中…" : "加入房間"}
            </button>
          </form>
        </>
      )}
      {banner && !room.roomExpired && (
        <p className="warn" role="alert">
          {banner}
          {room.needsHomeLink && (
            <>
              {" "}
              <button type="button" className="link" onClick={room.onGoHome}>
                {ROOM_LINK_HOME_LABEL}
              </button>
            </>
          )}
        </p>
      )}
      {room.error && !room.needsHomeLink && (
        <p ref={errorRef} className="warn" role="alert">
          {room.error}
        </p>
      )}
    </div>
  );

  if (embedded) {
    return (
      <div className="room-panel room-panel--embedded">
        <div className="room-panel__header">
          <h2 className="room-panel__title">
            {inRoom ? (
              <>
                房間 <span className="room-code">{room.code}</span>
                {room.reconnecting && <span className="room-panel__state"> · 重新連線中</span>}
              </>
            ) : (
              "一起看地圖"
            )}
          </h2>
          {onClose && (
            <button type="button" className="room-panel__close" aria-label="關閉「一起看地圖」" title="關閉" onClick={onClose}>
              <X size={16} aria-hidden />
            </button>
          )}
        </div>
        {body}
      </div>
    );
  }

  return (
    <section ref={sectionRef} className="room-panel" aria-label="房間">
      <h2>
        <button
          type="button"
          className="room-panel__toggle"
          aria-expanded={open}
          aria-controls="room-panel-body"
          onClick={toggle}
        >
          <span>
            {inRoom ? (
              <>
                房間 <span className="room-code">{room.code}</span>
                {room.reconnecting && <span className="room-panel__state"> · 重新連線中</span>}
              </>
            ) : (
              "一起看地圖"
            )}
          </span>
          <ChevronDown size={18} aria-hidden className="room-panel__chevron" />
        </button>
      </h2>
      {body}
    </section>
  );
}
