import type { RouteOk } from "../types/api";
import { MAX_DURATION_S, MIN_DURATION_S, formatKm, formatMeters, formatMs } from "./format";
import type { Endpoints } from "./route";

interface Props {
  endpoints: Endpoints;
  notice: string | null;
  onClear: () => void;
  durationText: string;
  onDurationText: (text: string) => void;
  canRoute: boolean;
  solving: boolean;
  onRoute: () => void;
}

function hintFor(e: Endpoints): string {
  if (!e.source) return "在地圖上點一下放起點";
  if (!e.target) return "再點一下放終點";
  return "拖曳標記可調整位置";
}

export default function RoutePanel(p: Props) {
  const empty = !p.endpoints.source && !p.endpoints.target;
  return (
    <>
      <section>
        <h2>起點與終點</h2>
        <p className="hint">{hintFor(p.endpoints)}</p>
        {p.notice && <p className="warn">{p.notice}</p>}
        <button type="button" disabled={empty} onClick={p.onClear}>
          清除
        </button>
      </section>
      <div className="controls">
        <label className="duration">
          動畫總長（秒）
          <input
            type="number"
            min={MIN_DURATION_S}
            max={MAX_DURATION_S}
            step={1}
            value={p.durationText}
            onChange={(e) => p.onDurationText(e.target.value)}
          />
        </label>
        <button type="button" className="primary" disabled={!p.canRoute || p.solving} onClick={p.onRoute}>
          {p.solving ? "計算中…" : "找路線"}
        </button>
      </div>
    </>
  );
}

export function RouteResult({ result }: { result: RouteOk }) {
  return (
    <section className="result">
      <h2>路線</h2>
      <dl>
        <dt>道路距離</dt>
        <dd>{formatKm(result.distance_m)}</dd>
        <dt>已確定路口</dt>
        <dd>{result.visited_nodes.toLocaleString()}</dd>
        <dt>已檢查道路</dt>
        <dd>{result.explored_edges.toLocaleString()}</dd>
        <dt>計算耗時</dt>
        <dd>{formatMs(result.execution_time_ms)}</dd>
        <dt>起點離道路</dt>
        <dd>{formatMeters(result.source.snap_distance_m)}</dd>
        <dt>終點離道路</dt>
        <dd>{formatMeters(result.target.snap_distance_m)}</dd>
      </dl>
      {result.notes.map((n, i) => (
        <p key={i} className="note">
          {n}
        </p>
      ))}
    </section>
  );
}
