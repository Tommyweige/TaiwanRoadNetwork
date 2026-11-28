import type { Friend } from "./friends";

interface Props {
  friends: Friend[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  /** Shown when the list is empty. */
  emptyHint?: string;
  /** aria-label of each name input. */
  nameLabel?: string;
}

const DEFAULT_EMPTY_HINT = "在地圖上點一下，放第一位朋友。至少要 2 位才能找集合點。";

export default function FriendList({
  friends,
  onRename,
  onRemove,
  emptyHint = DEFAULT_EMPTY_HINT,
  nameLabel = "朋友名字",
}: Props) {
  if (friends.length === 0) {
    return <p className="hint">{emptyHint}</p>;
  }
  return (
    <ul className="friend-list">
      {friends.map((f) => (
        <li key={f.id}>
          <span className="swatch" style={{ background: f.color }} aria-hidden />
          <input aria-label={nameLabel} value={f.name} maxLength={20} onChange={(e) => onRename(f.id, e.target.value)} />
          <button
            type="button"
            className="link"
            aria-label={`移除 ${f.name.trim() || "這位"}`}
            onClick={() => onRemove(f.id)}
          >
            移除
          </button>
        </li>
      ))}
    </ul>
  );
}
