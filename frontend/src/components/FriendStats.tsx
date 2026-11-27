import type { Player } from "../animation/player";
import type { SolveOk } from "../types/api";
import { formatMs } from "./format";

export default function FriendStats({ player, result }: { player: Player; result: SolveOk }) {
  const finished = player.status === "finished";
  return (
    <ul className="stats">
      {result.friends.map((f) => (
        <li key={f.friend_id}>
          <span className="swatch" style={{ background: f.color }} aria-hidden />
          <strong>{f.name}</strong>
          <span>已確定路口 {player.settledCount(f.friend_id).toLocaleString()}</span>
          <span>待確認路口 {player.frontierCount(f.friend_id).toLocaleString()}</span>
          {finished && <span>已檢查道路 {f.explored_edges.toLocaleString()}</span>}
          {finished && <span>計算耗時 {formatMs(f.execution_time_ms)}</span>}
        </li>
      ))}
    </ul>
  );
}
