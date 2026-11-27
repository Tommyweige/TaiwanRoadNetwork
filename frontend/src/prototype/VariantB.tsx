/** Throwaway prototype B 「搜尋波前」: the search is the show. HUD on top, toolbar at the bottom. */
import { useEffect } from "react";
import { STEP_FRACTION, type Player } from "../animation/player";
import { Errors } from "./Shared";
import type { ProtoCtx } from "./types";
import { kmText } from "./variantLayers";

const SLIDER_STEPS = Math.round(1 / STEP_FRACTION);

/** The Player has no seek; walk there with its manual steps (1/50 of the timeline each). */
function seek(player: Player, target: number): void {
  const cur = Math.round(player.progress * SLIDER_STEPS);
  if (target >= SLIDER_STEPS) {
    player.skipToEnd();
    return;
  }
  for (let i = cur; i < target; i++) player.stepForward();
  for (let i = cur; i > target; i--) player.stepBackward();
  if (cur === target && player.status === "playing") player.pause(performance.now());
}

export default function VariantB({ ctx }: { ctx: ProtoCtx }) {
  const { run, shownResult } = ctx;
  const player = run?.player ?? null;
  const finished = player?.status === "finished";

  // B only shows the meeting-point flow.
  const { mode, onMode } = ctx;
  useEffect(() => {
    if (mode !== "meeting") onMode("meeting");
  }, [mode, onMode]);

  let settled = 0;
  let frontier = 0;
  let compMs = 0;
  if (player && shownResult) {
    for (const f of shownResult.friends) {
      settled += player.settledCount(f.friend_id);
      frontier += player.frontierCount(f.friend_id);
      compMs += f.execution_time_ms;
    }
  }
  const progress = player?.progress ?? 0;
  const pct = Math.round(progress * 100);

  const toggle = () => {
    if (!player) return;
    const now = performance.now();
    if (player.status === "playing") player.pause(now);
    else player.play(now);
  };

  return (
    <div className="pv pv-B">
      {ctx.map}

      <div className="pb-hud" aria-live="off">
        <div className="pb-stat pb-big">
          <span className="pb-num">{settled.toLocaleString()}</span>
          <span className="pb-label">已確定路口</span>
        </div>
        <div className="pb-stat">
          <span className="pb-num">{pct}%</span>
          <span className="pb-label">進度</span>
        </div>
        <div className="pb-stat">
          <span className="pb-num">{(compMs * progress).toFixed(1)}</span>
          <span className="pb-label">計算毫秒</span>
        </div>
        <div className="pb-stat pb-hide-phone">
          <span className="pb-num">{frontier.toLocaleString()}</span>
          <span className="pb-label">波前路口</span>
        </div>
      </div>

      <div className="pb-bottom">
        <ul className="pb-chips">
          {ctx.friends.length === 0 && <li className="pb-chip pb-empty">點地圖放朋友（2–10 位）</li>}
          {ctx.friends.map((f) => {
            const r = shownResult?.friends.find((x) => x.friend_id === f.id);
            return (
              <li key={f.id} className="pb-chip" style={{ "--c": f.color } as React.CSSProperties}>
                <span className="pb-dot" />
                <span>{f.name}</span>
                {r && player && (
                  <span className="pb-chip-num">
                    {finished ? kmText(r.distance_m) : player.settledCount(f.id).toLocaleString()}
                  </span>
                )}
                <button type="button" aria-label={`移除${f.name}`} onClick={() => ctx.onRemove(f.id)}>
                  ×
                </button>
              </li>
            );
          })}
        </ul>
        {(ctx.notice || ctx.error || !ctx.durationOk) && (
          <div className="pb-msg">
            {ctx.notice && <p className="warn">{ctx.notice}</p>}
            <Errors ctx={ctx} />
          </div>
        )}

        <div className="pb-toolbar">
          {player ? (
            <>
              <button type="button" className="pb-btn pb-primary" onClick={toggle} aria-label="播放或暫停">
                {player.status === "playing" ? "❚❚" : "▶"}
              </button>
              <input
                type="range"
                className="pb-slider"
                aria-label="搜尋步驟"
                min={0}
                max={SLIDER_STEPS}
                step={1}
                value={Math.round(progress * SLIDER_STEPS)}
                onChange={(e) => seek(player, Number(e.target.value))}
              />
              <button type="button" className="pb-btn" onClick={() => player.restart(performance.now())}>
                重播
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="pb-btn pb-obj"
                onClick={() => ctx.onObjective(ctx.objective === "min_sum" ? "minimax" : "min_sum")}
              >
                {ctx.objective === "min_sum" ? "總距離最短" : "最遠那位最短"}
              </button>
              <button
                type="button"
                className="pb-btn pb-primary pb-go"
                disabled={!ctx.canSolve || ctx.solving}
                onClick={ctx.onSolve}
              >
                {ctx.solving ? "計算中…" : "開始搜尋"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
