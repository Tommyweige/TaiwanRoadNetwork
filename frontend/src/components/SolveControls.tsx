import { useId } from "react";
import type { Objective, RoutingCost } from "../types/api";
import { SHOP_CATEGORIES, type ShopCategoryId } from "./shopCategories";
import { solveProgressPercent, type SolvePhase } from "./solveProgress";
import { OBJECTIVE_HELP, OBJECTIVE_LABEL, showObjectivePicker } from "./objective";

interface Props {
  categories: readonly ShopCategoryId[];
  onToggleCategory: (id: ShopCategoryId) => void;
  friendCount: number;
  objective: Objective;
  onObjective: (o: Objective) => void;
  routing?: RoutingCost;
  onRouting?: (r: RoutingCost) => void;
  canSolve: boolean;
  solving: boolean;
  onSolve: () => void;
  solvePhase?: SolvePhase;
  solveWaitSeconds?: number;
  prepareProgress?: number | null;
  waitMessage?: string | null;
  onCancelSolve?: () => void;
  onRetrySolve?: () => void;
  showRetry?: boolean;
  /** When false, the wait status and the main button render elsewhere (phone sheet footer). */
  showAction?: boolean;
  /** When false, category chips are rendered elsewhere (phone collapsed footer). */
  showCategories?: boolean;
  /** Show secondary button to jump back to an existing result from Edit view. */
  canShowResult?: boolean;
  onShowResult?: () => void;
}

export { OBJECTIVE_LABEL } from "./objective";

const OBJECTIVES: { value: Objective; label: string }[] = [
  { value: "min_sum", label: OBJECTIVE_LABEL.min_sum },
  { value: "minimax", label: OBJECTIVE_LABEL.minimax },
];

const ROUTING_COSTS: { value: RoutingCost; label: string; title: string }[] = [
  { value: "time", label: "預估最快", title: "依 OSM 限速與道路均速估算最短時間（會走國道／快速道路）" },
  { value: "distance", label: "最短路程", title: "只依實際道路公里數選最短路徑" },
];

export function RoutingToggle({
  routing,
  onRouting,
}: {
  routing: RoutingCost;
  onRouting: (r: RoutingCost) => void;
}) {
  return (
    <div className="toggle objective-picker" role="radiogroup" aria-label="路線計算基準">
      {ROUTING_COSTS.map((r) => (
        <button
          key={r.value}
          type="button"
          role="radio"
          aria-checked={routing === r.value}
          title={r.title}
          className={routing === r.value ? "on" : ""}
          onClick={() => onRouting(r.value)}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

export function ShopCategories({
  categories,
  onToggleCategory,
}: {
  categories: readonly ShopCategoryId[];
  onToggleCategory: (id: ShopCategoryId) => void;
}) {
  return (
    <div className="shop-categories" role="group" aria-label="想去的種類">
      {SHOP_CATEGORIES.map((cat) => {
        const on = categories.includes(cat.id);
        return (
          <button
            key={cat.id}
            type="button"
            aria-pressed={on}
            className={on ? "on" : undefined}
            onClick={() => onToggleCategory(cat.id)}
          >
            {cat.label}
          </button>
        );
      })}
    </div>
  );
}

export default function SolveControls(p: Props) {
  const helpId = useId();
  return (
    <div className="controls">
      {showObjectivePicker(p.friendCount) ? (
        <div className="objective">
          <div className="toggle objective-picker" role="radiogroup" aria-label="集合點目標">
            {OBJECTIVES.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={p.objective === o.value}
                aria-describedby={helpId}
                className={p.objective === o.value ? "on" : ""}
                onClick={() => p.onObjective(o.value)}
              >
                {o.label}
              </button>
            ))}
          </div>
          {/* What the chosen goal means, always visible: no popover to open or clip. */}
          <p id={helpId} className="objective-callout">
            {OBJECTIVE_HELP[p.objective]}
          </p>
        </div>
      ) : null}
      {p.onRouting && (
        <RoutingToggle routing={p.routing ?? "time"} onRouting={p.onRouting} />
      )}
      {/* Chosen before solving: the search looks for these shops around the meeting point. */}
      {p.showCategories !== false && (
        <div className="shop-categories-block">
          <div className="section-header">
            <h2 className="shop-categories-heading">想去的種類</h2>
            <span className="section-header__meta">
              {p.categories.length === 0 ? "可複選" : `已選 ${p.categories.length} 項`}
            </span>
          </div>
          <ShopCategories categories={p.categories} onToggleCategory={p.onToggleCategory} />
        </div>
      )}
      {p.showAction !== false && p.waitMessage && (
        <div className="solve-wait" role="status">
          <p className="hint">{p.waitMessage}</p>
          {p.solvePhase && p.solvePhase !== "idle" && (
            <progress
              max={100}
              value={
                solveProgressPercent(p.solvePhase ?? "idle", p.solveWaitSeconds ?? 0, p.prepareProgress ?? null) ?? 0
              }
              aria-label="搜尋進度"
            />
          )}
          {(p.solvePhase === "computing" || p.solvePhase === "loading" || p.solvePhase === "preparing") &&
            p.onCancelSolve && (
              <button type="button" className="outline solve-cancel" onClick={p.onCancelSolve}>
                取消
              </button>
            )}
          {p.showRetry && p.onRetrySolve && (
            <button type="button" className="primary" onClick={p.onRetrySolve}>
              重試
            </button>
          )}
        </div>
      )}
      {p.showAction !== false && (
        <>
          {!p.canSolve && !p.solving && p.friendCount < 2 && (
            <p className="solve-ready-hint">再加 {2 - p.friendCount} 位朋友即可開始計算</p>
          )}
          <button type="button" className="primary" disabled={!p.canSolve || p.solving} onClick={p.onSolve}>
            {p.solving ? "計算中…" : "找集合點"}
          </button>
          {p.canShowResult && p.onShowResult && (
            <button type="button" className="bordered" onClick={p.onShowResult}>
              查看結果
            </button>
          )}
        </>
      )}
    </div>
  );
}
