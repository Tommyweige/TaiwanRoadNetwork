import type { Friend } from "./friends";

interface Props {
  friends: Friend[];
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
}

export default function FriendList({ friends, onRename, onRemove }: Props) {
  if (friends.length === 0) {
    return <p className="hint">在地圖上點一下，放第一位朋友。至少要 2 位才能找集合點。</p>;
  }
  return (
    <ul className="friend-list">
      {friends.map((f) => (
        <li key={f.id}>
          <span className="swatch" style={{ background: f.color }} aria-hidden />
          <input
            aria-label="朋友名字"
            value={f.name}
            maxLength={20}
            onChange={(e) => onRename(f.id, e.target.value)}
          />
          <button type="button" className="link" onClick={() => onRemove(f.id)}>
            移除
          </button>
        </li>
      ))}
    </ul>
  );
}
