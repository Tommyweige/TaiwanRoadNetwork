import type { Friend } from "./friends";

interface Props {
  friends: Friend[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  /** Shown when the list is empty. */
  emptyHint?: string;
  /** aria-label of each name input. */
  nameLabel?: string;
  /** Warning text keyed by friend id. */
  warnings?: Record<string, string>;
  /** In a shared room, only this friend can be renamed, and no row has 移除. */
  ownFriendId?: string | null;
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
  if (friends.length === 0) {
    return emptyHint ? <p className="hint">{emptyHint}</p> : null;
  }
  const shared = ownFriendId !== null;
  return (
    <ul className="friend-list">
      {friends.map((f) => {
        const warning = warnings?.[f.id];
        const mine = !shared || f.id === ownFriendId;
        return (
          <li key={f.id} className={warning ? "has-warning" : undefined}>
            <span className="swatch" style={{ background: f.color }} aria-hidden />
            {mine ? (
              <input aria-label={nameLabel} value={f.name} maxLength={20} onChange={(e) => onRename(f.id, e.target.value)} />
            ) : (
              <span className="name">{f.name.trim() || "朋友"}</span>
            )}
            {shared && mine && <span className="you-tag">你</span>}
            {!shared && (
              <button
                type="button"
                className="link link--danger"
                aria-label={`移除 ${f.name.trim() || "這位"}`}
                onClick={() => onRemove(f.id)}
              >
                移除
              </button>
            )}
            {warning && <p className="warn small">{warning}</p>}
          </li>
        );
      })}
    </ul>
  );
}
