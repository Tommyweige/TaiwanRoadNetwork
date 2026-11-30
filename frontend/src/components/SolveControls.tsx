import type { Objective } from "../types/api";
import type { Speed } from "./format";
import { SHOP_CATEGORIES, type ShopCategoryId } from "./shopCategories";
import SpeedPicker from "./SpeedPicker";
import { solveProgressPercent, type SolvePhase } from "./solveProgress";
import { ObjectiveModeHelp } from "./ObjectiveModeHelp";
import { OBJECTIVE_LABEL, TWO_FRIEND_OBJECTIVE_NOTE, showObjectivePicker } from "./objective";

interface Props {
  categories: readonly ShopCategoryId[];
  onToggleCategory: (id: ShopCategoryId) => void;
  friendCount: number;
  objective: Objective;
  onObjective: (o: Objective) => void;
  speed: Speed;
  onSpeed: (s: Speed) => void;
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
  /** When false, category chips render elsewhere (phone tab bar). */
  showCategoryPicker?: boolean;
  /** When false, the wait status and the main button render elsewhere (phone sheet footer). */
  showAction?: boolean;
}

export { OBJECTIVE_LABEL } from "./objective";

const OBJECTIVES: { value: Objective; label: string }[] = [
  { value: "min_sum", label: OBJECTIVE_LABEL.min_sum },
  { value: "minimax", label: OBJECTIVE_LABEL.minimax },
];

export function ShopCategories({
  categories,
  onToggleCategory,
}: Pick<Props, "categories" | "onToggleCategory">) {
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
  return (
    <div className="controls">
      {p.showCategoryPicker !== false && (
        <>
          <ShopCategories categories={p.categories} onToggleCategory={p.onToggleCategory} />
          {p.categories.length === 0 && <p className="hint">選類別可以找附近的店</p>}
        </>
      )}
      {showObjectivePicker(p.friendCount) ? (
        <div className="toggle objective-picker" role="radiogroup" aria-label="集合點目標">
          {OBJECTIVES.map((o) => (
            <div key={o.value} className="objective-option">
              <button
                type="button"
                role="radio"
                aria-checked={p.objective === o.value}
                className={p.objective === o.value ? "on" : ""}
                onClick={() => p.onObjective(o.value)}
              >
                {o.label}
              </button>
              <ObjectiveModeHelp objective={o.value} />
            </div>
          ))}
        </div>
      ) : (
        p.friendCount === 2 && <p className="hint">{TWO_FRIEND_OBJECTIVE_NOTE}</p>
      )}
      <SpeedPicker speed={p.speed} onSpeed={p.onSpeed} />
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
        <button type="button" className="primary" disabled={!p.canSolve || p.solving} onClick={p.onSolve}>
          {p.solving ? "計算中…" : "找集合點"}
        </button>
      )}
    </div>
  );
}
