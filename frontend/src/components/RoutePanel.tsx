import type { RouteOk } from "../types/api";
import { CoachTarget, useTeachableDisabled } from "../coach/Teaching";
import { formatMeters, formatMs, type Speed } from "./format";
import { routeView } from "./resultView";
import { SOURCE_ID, TARGET_ID, endpointName, type Endpoints } from "./route";
import SpeedPicker from "./SpeedPicker";

interface Props {
  endpoints: Endpoints;
  notice: string | null;
  onClear: () => void;
  onSwap: () => void;
  speed: Speed;
  onSpeed: (s: Speed) => void;
  canRoute: boolean;
  solving: boolean;
  onRoute: () => void;
  /** Warning text keyed by endpoint id. */
  warnings?: Record<string, string>;
}

function hintFor(e: Endpoints): string {
  if (!e.source) return "在地圖上點一下放起點";
  if (!e.target) return "再點一下放終點";
  return "拖曳標記可調整位置";
}

export default function RoutePanel(p: Props) {
  const source = p.endpoints.source;
  const target = p.endpoints.target;
  const empty = !source && !target;
  const clearDisabled = useTeachableDisabled(empty);
  const swapDisabled = useTeachableDisabled(!source || !target);
  const routeDisabled = useTeachableDisabled(!p.canRoute || p.solving);
  return (
    <>
      <CoachTarget id="route">
        <section>
          <h2>起點與終點</h2>
          <p className="hint">{hintFor(p.endpoints)}</p>
          {source && <p>起點：{endpointName(source, "起點")}</p>}
          {p.warnings?.[SOURCE_ID] && <p className="warn small">{p.warnings[SOURCE_ID]}</p>}
          {target && <p>終點：{endpointName(target, "終點")}</p>}
          {p.warnings?.[TARGET_ID] && <p className="warn small">{p.warnings[TARGET_ID]}</p>}
          {p.notice && <p className="warn">{p.notice}</p>}
          <button type="button" disabled={clearDisabled} onClick={p.onClear}>
            清除
          </button>
          <button type="button" disabled={swapDisabled} onClick={p.onSwap}>
            對調
          </button>
        </section>
      </CoachTarget>
      <div className="controls">
        <SpeedPicker speed={p.speed} onSpeed={p.onSpeed} />
        <CoachTarget id="routeSolve">
          <button type="button" className="primary" disabled={routeDisabled} onClick={p.onRoute}>
            {p.solving ? "計算中…" : "找路線"}
          </button>
        </CoachTarget>
      </div>
    </>
  );
}

export function RouteResult({ result }: { result: RouteOk }) {
  const view = routeView(result);
  return (
    <section className="result result-card">
      <h2>路線：{view.distanceText}</h2>
      <p>開車{view.driveText}</p>
      <p className="hint">開車時間以平均時速 40 公里粗估，不是導航時間</p>
      {view.sourceSnapNote && <p className="muted small">起點{view.sourceSnapNote}</p>}
      {view.targetSnapNote && <p className="muted small">終點{view.targetSnapNote}</p>}
      {view.notes.map((n, i) => (
        <p key={i} className="note">
          {n}
        </p>
      ))}
    </section>
  );
}

export function RouteDetails({ result }: { result: RouteOk }): JSX.Element {
  return (
    <dl>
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
  );
}
