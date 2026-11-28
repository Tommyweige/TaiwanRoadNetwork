import type { SolveOk } from "../types/api";
import { formatCoord, formatKm, formatLocation, formatMeters } from "./format";

export default function ResultPanel({ result, title = "集合點" }: { result: SolveOk; title?: string }) {
  const m = result.meeting;
  return (
    <section className="result">
      <h2>{title}</h2>
      <p className="place">{formatLocation(m.county, m.district)}</p>
      <p className="muted">座標 {formatCoord(m.lon, m.lat)}</p>
      <dl>
        <dt>總距離</dt>
        <dd>{formatKm(result.total_distance_m)}</dd>
        <dt>最遠那位</dt>
        <dd>{formatKm(result.max_distance_m)}</dd>
      </dl>
      <ul className="friend-distances">
        {result.friends.map((f) => (
          <li key={f.friend_id}>
            <span className="swatch" style={{ background: f.color }} aria-hidden />
            {f.name}：{formatKm(f.distance_m)}
            <span className="muted">（離道路 {formatMeters(f.snap_distance_m)}）</span>
          </li>
        ))}
      </ul>
      {result.tie_note && <p className="note">{result.tie_note}</p>}
      {result.notes.map((n, i) => (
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
