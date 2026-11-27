/** Throwaway prototype C 「明亮故事」: light map, a three-step guided card. */
import { useEffect, useState } from "react";
import PlaybackControls from "../components/PlaybackControls";
import { RouteResult } from "../components/RoutePanel";
import { formatKm, formatLocation, formatMeters } from "../components/format";
import type { SolveOk } from "../types/api";
import { ModeTabs, Setup } from "./Shared";
import type { ProtoCtx } from "./types";

type Step = 1 | 2 | 3;
const STEPS: { n: Step; label: string }[] = [
  { n: 1, label: "放朋友" },
  { n: 2, label: "看搜尋" },
  { n: 3, label: "結果" },
];

export default function VariantC({ ctx }: { ctx: ProtoCtx }) {
  const { run, shownResult } = ctx;
  const auto: Step = !run ? 1 : run.player.status === "finished" ? 3 : 2;
  const [manual, setManual] = useState<Step | null>(null);
  useEffect(() => setManual(null), [auto]);
  const step = manual ?? auto;
  const isRoute = ctx.mode === "route";

  return (
    <div className="pv pv-C">
      <div className="pc-map">{ctx.map}</div>
      <aside className="pc-card">
        <ol className="pc-stepper">
          {STEPS.map((s) => (
            <li key={s.n}>
              <button
                type="button"
                className={`${s.n === step ? "on" : ""}${s.n <= auto ? " reached" : ""}`}
                disabled={s.n > auto}
                onClick={() => setManual(s.n)}
              >
                <span className="pc-num">{s.n}</span>
                {isRoute && s.n === 1 ? "放起終點" : s.label}
              </button>
            </li>
          ))}
        </ol>

        {step === 1 && (
          <div className="pc-body">
            <h1>{isRoute ? "兩點之間怎麼走最短？" : "大家約在哪裡最公平？"}</h1>
            <p className="muted">{ctx.graphText}</p>
            <ModeTabs ctx={ctx} />
            <p className="pc-lead">
              {isRoute
                ? "在地圖上點兩下，放起點和終點。"
                : "在地圖上點一下放一位朋友，至少 2 位、最多 10 位。標記可以拖曳。"}
            </p>
            <Setup ctx={ctx} />
          </div>
        )}

        {step === 2 && run && shownResult && (
          <div className="pc-body">
            <h1>每個人從自己出發，往外擴散</h1>
            <p className="pc-lead">
              Dijkstra 演算法每一步都確定「目前最近」的那個路口。顏色越往外，代表離出發點越遠。
            </p>
            <PlaybackControls player={run.player} />
            <ul className="pc-progress">
              {shownResult.friends.map((f) => (
                <li key={f.friend_id}>
                  <span className="swatch" style={{ background: f.color }} aria-hidden />
                  <strong>{f.name}</strong>
                  <span className="muted">
                    已確定 {run.player.settledCount(f.friend_id).toLocaleString()} 個路口
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {step === 3 && run && shownResult && (
          <div className="pc-body">
            {isRoute && ctx.routeResult ? (
              <RouteResult result={ctx.routeResult} />
            ) : (
              <ResultStep result={shownResult} />
            )}
            <button type="button" className="pc-again" onClick={() => run.player.restart(performance.now())}>
              再看一次搜尋
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}

function ResultStep({ result }: { result: SolveOk }) {
  const max = Math.max(1, ...result.friends.map((f) => f.distance_m));
  const m = result.meeting;
  return (
    <>
      <div className="pc-place">
        <p className="pc-kicker">集合點</p>
        <h1>{result.nearby_places[0]?.name ?? formatLocation(m.county, m.district)}</h1>
        <p className="muted">{formatLocation(m.county, m.district)}</p>
        <p>
          總距離 <strong>{formatKm(result.total_distance_m)}</strong>，最遠那位{" "}
          <strong>{formatKm(result.max_distance_m)}</strong>
        </p>
        {result.nearby_places.length > 0 ? (
          <ul className="pc-nearby">
            {result.nearby_places.map((p) => (
              <li key={p.place_id}>
                <span>{p.name}</span>
                <span className="muted">
                  {p.category} · {formatMeters(p.distance_m)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">附近 500 公尺內沒有找到地點</p>
        )}
      </div>
      <ul className="pc-friends">
        {result.friends.map((f) => (
          <li key={f.friend_id} className="pc-friend">
            <div className="pc-friend-row">
              <strong>{f.name}</strong>
              <span>{formatKm(f.distance_m)}</span>
            </div>
            <div className="pc-bar">
              <div style={{ width: `${(f.distance_m / max) * 100}%`, background: f.color }} />
            </div>
          </li>
        ))}
      </ul>
      {result.tie_note && <p className="note">{result.tie_note}</p>}
    </>
  );
}
