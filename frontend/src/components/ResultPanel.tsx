import { Fragment } from "react";
import type { SolveOk } from "../types/api";
import { formatCoord, formatKm, formatLocation, formatMeters, formatMs } from "./format";
import { cleanNotes, rankFriends } from "./resultView";

export default function ResultPanel({
  result,
  title = "集合點",
}: {
  result: SolveOk;
  title?: string;
  /** Accepted for a later card variant; not shown yet. */
  objective?: "min_sum" | "minimax";
}) {
  const m = result.meeting;
  const ranked = rankFriends(result);
  return (
    <section className="result result-card">
      <h2>
        {title}：{formatLocation(m.county, m.district)}
      </h2>
      <ol className="ranked">
        {ranked.map((f) => (
          <li key={f.friend_id}>
            <span className="swatch" style={{ background: f.color }} aria-hidden />
            <strong>{f.name}</strong> {f.distanceText} · 開車{f.driveText}
            {f.farthest && <span className="tag">最遠</span>}
            {f.snapNote && <span className="muted small">（{f.snapNote}）</span>}
          </li>
        ))}
      </ol>
      {ranked.length > 0 && <p className="hint">開車時間以平均時速 40 公里粗估，不是導航時間</p>}
      {result.friends.length >= 2 && <p className="muted">總距離 {formatKm(result.total_distance_m)}</p>}
      {result.tie_note && <p className="note">{result.tie_note}</p>}
      {cleanNotes(result.notes).map((n, i) => (
        <p key={i} className="note">
          {n}
        </p>
      ))}
      <h3>附近地點</h3>
      {result.nearby_places.length === 0 ? (
        <p className="muted">附近 500 公尺內沒有找到地點</p>
      ) : (
        <ul className="places">
          {result.nearby_places.map((p) => (
            <li key={p.place_id}>
              <span>{p.name}</span>
              <span className="muted">
                {p.category} · {formatMeters(p.distance_m)}
              </span>
            </li>
          ))}
        </ul>
      )}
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
