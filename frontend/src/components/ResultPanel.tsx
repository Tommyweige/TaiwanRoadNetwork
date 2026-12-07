import { Fragment } from "react";
import type { SolveOk } from "../types/api";
import { formatCoord, formatKm, formatLocation, formatMeters, formatMs } from "./format";
import { cleanNotes, rankFriends, travelImbalanceHint } from "./resultView";

export default function ResultPanel({
  result,
  title = "集合點",
  objective,
}: {
  result: SolveOk;
  title?: string;
  /** Accepted for a later card variant; not shown yet. */
  objective?: "min_sum" | "minimax";
}) {
  const m = result.meeting;
  const ranked = rankFriends(result);
  const imbalance =
    title === "集合點" && objective !== undefined ? travelImbalanceHint(result, objective) : null;
  return (
    <section className="result result-card">
      <h2>
        {title}：{m.name ? m.name : formatLocation(m.county, m.district)}
      </h2>
      {m.name && <p className="muted">{formatLocation(m.county, m.district)}</p>}
      <ol className="ranked">
        {ranked.map((f) => (
          <li key={f.friend_id}>
            <span className="swatch" style={{ background: f.color }} aria-hidden />
            <span className="ranked__text">
              <strong>{f.name}</strong> {f.distanceText} · 開車{f.driveText}
              {objective === "minimax" && f.farthest && <span className="tag">最遠</span>}
              {objective === "min_sum" && ranked[0]?.friend_id === f.friend_id && (
                <span className="tag">最近</span>
              )}
              {f.snapNote && <span className="muted small">（{f.snapNote}）</span>}
            </span>
          </li>
        ))}
      </ol>
      {ranked.length > 0 && <p className="hint">開車時間以平均時速 40 公里粗估，不是導航時間</p>}
      {imbalance && <p className="warn">{imbalance}</p>}
      {result.friends.length >= 2 && <p className="muted">總距離 {formatKm(result.total_distance_m)}</p>}
      {result.tie_note && <p className="note">{result.tie_note}</p>}
      {cleanNotes(result.notes).map((n, i) => (
        <p key={i} className="note">
          {n}
        </p>
      ))}
    </section>
  );
}

export function MeetingDetails({ result }: { result: SolveOk }): JSX.Element {
  return (
    <dl>
      <dt>座標</dt>
      <dd>{formatCoord(result.meeting.lon, result.meeting.lat)}</dd>
      {result.friends.map((f) => (
        <Fragment key={f.friend_id}>
          <dt>{f.name} · 已確定路口</dt>
          <dd>{f.visited_nodes.toLocaleString()}</dd>
          <dt>{f.name} · 已檢查道路</dt>
          <dd>{f.explored_edges.toLocaleString()}</dd>
          <dt>{f.name} · 計算耗時</dt>
          <dd>{formatMs(f.execution_time_ms)}</dd>
          <dt>{f.name} · 離道路</dt>
          <dd>{formatMeters(f.snap_distance_m)}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
