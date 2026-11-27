/** Throwaway prototype A 「霓虹夜城」: full-screen dark map, bottom sheet (phone) / floating card (desktop). */
import { useRef, useState } from "react";
import PlaybackControls from "../components/PlaybackControls";
import { ModeTabs, Setup } from "./Shared";
import type { ProtoCtx } from "./types";
import { kmText, meetingName } from "./variantLayers";

export default function VariantA({ ctx }: { ctx: ProtoCtx }) {
  const [open, setOpen] = useState(true);
  const dragY = useRef<number | null>(null);
  const { run, shownResult } = ctx;
  const finished = run?.player.status === "finished";

  const onPointerDown = (e: React.PointerEvent) => {
    dragY.current = e.clientY;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = dragY.current;
    dragY.current = null;
    if (start === null) return;
    const dy = e.clientY - start;
    if (dy > 30) setOpen(false);
    else if (dy < -30) setOpen(true);
    else setOpen((o) => !o);
  };

  return (
    <div className="pv pv-A">
      {ctx.map}
      <aside className={`pa-panel${open ? "" : " collapsed"}`}>
        <button
          type="button"
          className="pa-handle"
          aria-label={open ? "收起面板" : "展開面板"}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
        >
          <span />
        </button>
        <header className="pa-head">
          <h1>今晚在哪見？</h1>
          <p className="pa-muted">{ctx.graphText}</p>
        </header>

        {finished && shownResult && (
          <div className="pa-result">
            <p className="pa-meet">{meetingName(shownResult, run?.endLabel ?? "集合點")}</p>
            <ul className="pa-friends">
              {shownResult.friends.map((f) => (
                <li key={f.friend_id}>
                  <span className="pa-avatar" style={{ "--c": f.color } as React.CSSProperties}>
                    {Array.from(f.name.trim())[0] ?? "?"}
                  </span>
                  <span className="pa-name">{f.name}</span>
                  <span className="pa-km">{kmText(f.distance_m)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="pa-body">
          {run && !finished && <p className="pa-muted">搜尋中…路線會在搜尋結束後亮起。</p>}
          {run && <PlaybackControls player={run.player} />}
          <ModeTabs ctx={ctx} />
          <Setup ctx={ctx} />
          <p className="pa-muted small">道路距離沿可開車道路計算，未考慮轉彎限制。</p>
        </div>
      </aside>
    </div>
  );
}
