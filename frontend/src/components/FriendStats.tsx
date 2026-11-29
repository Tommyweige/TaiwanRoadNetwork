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
          <span title="距離已經定案、不會再變短的路口（settled）">
            已確定路口（settled） {player.settledCount(f.friend_id).toLocaleString()}
          </span>
          <span title="已經發現、距離還可能變短、還在優先佇列裡的路口（frontier）">
            待確認路口（frontier） {player.frontierCount(f.friend_id).toLocaleString()}
          </span>
          {finished && (
            <span title="沿出路檢查會不會更近的次數（relaxation）">
              已檢查道路（relaxation） {f.explored_edges.toLocaleString()}
            </span>
          )}
          {finished && <span>計算耗時 {formatMs(f.execution_time_ms)}</span>}
        </li>
      ))}
    </ul>
  );
}
