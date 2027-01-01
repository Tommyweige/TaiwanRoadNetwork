import { useRef } from "react";
import { Bike, Car, MoreHorizontal, TriangleAlert, X } from "lucide-react";
import { schemeRouteColor, useColorScheme } from "../theme";
import type { TravelMode } from "../types/api";
import type { Friend } from "./friends";

const LONG_PRESS_MS = 480;
const LONG_PRESS_MOVE_PX = 8;

interface Props {
  friends: Friend[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  /** Toggle one friend between car and scooter. */
  onChangeMode?: (id: string, mode: TravelMode) => void;
  /** Shown when the list is empty. */
  emptyHint?: string;
  /** aria-label of each name input. */
  nameLabel?: string;
  /** Warning text keyed by friend id. The row is flagged; the sentence itself is shown once, above. */
  warnings?: Record<string, string>;
  /** In a shared room, only this friend can be renamed, and no row has 移除. */
  ownFriendId?: string | null;
  /** True when the shared room restricts placement to GPS only. */
  gpsOnly?: boolean;
  /** Open the context/long-press action menu for one friend. */
  onOpenMenu?: (id: string, pos: { x: number; y: number }) => void;
}

/** A row's warning mark. The text is for screen readers and the hover tip. */
export function RowWarning({ text }: { text: string }) {
  return (
    <span className="row-warning" role="img" aria-label={text} title={text}>
      <TriangleAlert size={18} aria-hidden />
    </span>
  );
}

const DEFAULT_EMPTY_HINT = "在地圖上點一下，放第一位朋友。至少要 2 位才能找集合點。";

export default function FriendList({
  friends,
  onRename,
  onRemove,
  onChangeMode,
  emptyHint = DEFAULT_EMPTY_HINT,
  nameLabel = "朋友名字",
  warnings,
  ownFriendId = null,
  gpsOnly = false,
  onOpenMenu,
}: Props) {
  const scheme = useColorScheme();
  const pressRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  const lastValidNameRef = useRef<Map<string, string>>(new Map());
  const cancelPress = () => {
    if (pressRef.current !== null) {
      window.clearTimeout(pressRef.current.timer);
      pressRef.current = null;
    }
  };

  if (friends.length === 0) {
    return emptyHint ? <p className="hint">{emptyHint}</p> : null;
  }
  const shared = ownFriendId !== null;
  return (
    <ul className="friend-list">
      {friends.map((f) => {
        const warning = warnings?.[f.id];
        const mine = !shared || f.id === ownFriendId;
        const [r, g, b] = schemeRouteColor(f.color, scheme);
        const displayName = f.name.trim() || "朋友";
        if (f.name.trim()) lastValidNameRef.current.set(f.id, f.name);
        return (
          <li
            key={f.id}
            className={[warning ? "has-warning" : "", f.online === false ? "is-offline" : ""].join(" ").trim() || undefined}
            onContextMenu={(event) => {
              if (!onOpenMenu) return;
              // Keep native text editing menu inside the name input itself.
              if (event.target instanceof HTMLInputElement) return;
              event.preventDefault();
              onOpenMenu(f.id, { x: event.clientX, y: event.clientY });
            }}
            onTouchStart={(event) => {
              if (!onOpenMenu || event.touches.length !== 1) {
                cancelPress();
                return;
              }
              if (event.target instanceof HTMLButtonElement) return;
              const touch = event.touches[0];
              if (!touch) return;
              cancelPress();
              const x = touch.clientX;
              const y = touch.clientY;
              const target = event.target;
              const timer = window.setTimeout(() => {
                pressRef.current = null;
                // Blur inline input when opening the action sheet so the mobile keyboard stays closed.
                if (target instanceof HTMLInputElement) target.blur();
                onOpenMenu(f.id, { x, y });
              }, LONG_PRESS_MS);
              pressRef.current = { timer, x, y };
            }}
            onTouchMove={(event) => {
              if (!pressRef.current) return;
              if (event.touches.length !== 1) {
                cancelPress();
                return;
              }
              const touch = event.touches[0];
              if (!touch) return;
              if (Math.hypot(touch.clientX - pressRef.current.x, touch.clientY - pressRef.current.y) > LONG_PRESS_MOVE_PX) {
                cancelPress();
              }
            }}
            onTouchEnd={cancelPress}
            onTouchCancel={cancelPress}
          >
            <span className="swatch" style={{ background: `rgb(${r}, ${g}, ${b})` }} aria-hidden />
            {mine ? (
              <input
                aria-label={nameLabel}
                value={f.name}
                maxLength={20}
                onChange={(e) => onRename(f.id, e.target.value)}
                onBlur={(e) => {
                  if (!e.target.value.trim()) {
                    onRename(f.id, lastValidNameRef.current.get(f.id) ?? "朋友");
                  }
                }}
              />
            ) : (
              <span className="name">{displayName}</span>
            )}
            {warning && <RowWarning text={warning} />}
            {shared && mine && <span className="you-tag">你</span>}
            {/* Their browser dropped; the seat waits for it to come back. */}
            {shared && !mine && f.online === false && <span className="offline-tag">離線中</span>}
            {shared && f.online !== false && f.placed === false && (
              <span className="offline-tag">{mine ? (gpsOnly ? "請按定位" : "點地圖放點") : "未放點"}</span>
            )}
            {onChangeMode && (mine ? (
              <button
                type="button"
                className={`friend-list__mode${f.mode === "scooter" ? " is-scooter" : ""}`}
                aria-label={`${displayName} 交通方式：目前${f.mode === "scooter" ? "機車" : "汽車"}，點擊切換`}
                title={f.mode === "scooter" ? "目前：機車（點擊切換為汽車）" : "目前：汽車（點擊切換為機車）"}
                onClick={() => onChangeMode(f.id, f.mode === "scooter" ? "car" : "scooter")}
              >
                {f.mode === "scooter" ? <Bike size={15} aria-hidden /> : <Car size={15} aria-hidden />}
              </button>
            ) : f.mode === "scooter" ? (
              <span className="friend-list__mode-badge" title="機車">
                <Bike size={13} aria-hidden />
              </span>
            ) : null)}
            {onOpenMenu && (
              <button
                type="button"
                className="friend-list__more"
                aria-label={`${displayName} 的更多操作`}
                title="更多操作（也可右鍵／長按）"
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  onOpenMenu(f.id, { x: rect.left, y: rect.bottom + 4 });
                }}
              >
                <MoreHorizontal size={16} aria-hidden />
              </button>
            )}
            {!shared && (
              <button
                type="button"
                className="friend-list__remove"
                aria-label={`移除 ${f.name.trim() || "這位"}`}
                title="移除"
                onClick={() => onRemove(f.id)}
              >
                <X size={16} aria-hidden />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
