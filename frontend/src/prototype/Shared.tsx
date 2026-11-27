/** Throwaway prototype: setup pieces shared by the variant layouts. */
import FriendList from "../components/FriendList";
import RoutePanel from "../components/RoutePanel";
import SolveControls from "../components/SolveControls";
import type { Mode, ProtoCtx } from "./types";

const TABS: { value: Mode; label: string }[] = [
  { value: "meeting", label: "集合點" },
  { value: "route", label: "單一路線" },
];

export function ModeTabs({ ctx }: { ctx: ProtoCtx }) {
  return (
    <div className="toggle" role="tablist" aria-label="模式">
      {TABS.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={ctx.mode === t.value}
          className={ctx.mode === t.value ? "on" : ""}
          onClick={() => ctx.onMode(t.value)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Friend list + solve controls, or the route panel; plus validation and errors. */
export function Setup({ ctx }: { ctx: ProtoCtx }) {
  return (
    <>
      {ctx.mode === "route" ? (
        <RoutePanel
          endpoints={ctx.endpoints}
          notice={ctx.notice}
          onClear={ctx.onClearEndpoints}
          durationText={ctx.durationText}
          onDurationText={ctx.onDurationText}
          canRoute={ctx.canRoute}
          solving={ctx.solving}
          onRoute={ctx.onRoute}
        />
      ) : (
        <>
          <section>
            <h2>朋友（{ctx.friends.length}/10）</h2>
            <FriendList friends={ctx.friends} onRename={ctx.onRename} onRemove={ctx.onRemove} />
            {ctx.notice && <p className="warn">{ctx.notice}</p>}
          </section>
          <SolveControls
            objective={ctx.objective}
            onObjective={ctx.onObjective}
            durationText={ctx.durationText}
            onDurationText={ctx.onDurationText}
            canSolve={ctx.canSolve}
            solving={ctx.solving}
            onSolve={ctx.onSolve}
          />
        </>
      )}
      <Errors ctx={ctx} />
    </>
  );
}

export function Errors({ ctx }: { ctx: ProtoCtx }) {
  return (
    <>
      {!ctx.durationOk && <p className="warn">動畫總長請輸入 1 到 120 秒</p>}
      {ctx.error && (
        <p className="error" role="alert">
          {ctx.error}
        </p>
      )}
    </>
  );
}
