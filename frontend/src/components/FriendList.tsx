import { TriangleAlert, X } from "lucide-react";
import { schemeRouteColor, useColorScheme } from "../theme";
import type { Friend } from "./friends";

interface Props {
  friends: Friend[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  /** Shown when the list is empty. */
  emptyHint?: string;
  /** aria-label of each name input. */
  nameLabel?: string;
  /** Warning text keyed by friend id. The row is flagged; the sentence itself is shown once, above. */
  warnings?: Record<string, string>;
  /** In a shared room, only this friend can be renamed, and no row has 移除. */
  ownFriendId?: string | null;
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
  emptyHint = DEFAULT_EMPTY_HINT,
  nameLabel = "朋友名字",
  warnings,
  ownFriendId = null,
}: Props) {
  const scheme = useColorScheme();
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
        return (
          <li
            key={f.id}
            className={[warning ? "has-warning" : "", f.online === false ? "is-offline" : ""].join(" ").trim() || undefined}
          >
            <span className="swatch" style={{ background: `rgb(${r}, ${g}, ${b})` }} aria-hidden />
            {mine ? (
              <input aria-label={nameLabel} value={f.name} maxLength={20} onChange={(e) => onRename(f.id, e.target.value)} />
            ) : (
              <span className="name">{f.name.trim() || "朋友"}</span>
            )}
            {warning && <RowWarning text={warning} />}
            {shared && mine && <span className="you-tag">你</span>}
            {/* Their browser dropped; the seat waits for it to come back. */}
            {shared && !mine && f.online === false && <span className="offline-tag">離線中</span>}
            {shared && f.online !== false && f.placed === false && (
              <span className="offline-tag">{mine ? "點地圖放點" : "未放點"}</span>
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
