import type { Objective } from "../types/api";
import type { Speed } from "./format";
import { SHOP_CATEGORIES, type ShopCategoryId } from "./shopCategories";
import SpeedPicker from "./SpeedPicker";

interface Props {
  categories: readonly ShopCategoryId[];
  onToggleCategory: (id: ShopCategoryId) => void;
  objective: Objective;
  onObjective: (o: Objective) => void;
  speed: Speed;
  onSpeed: (s: Speed) => void;
  canSolve: boolean;
  solving: boolean;
  onSolve: () => void;
}

/** Visible names for the two meeting goals. The values sent to the solver stay min_sum and minimax. */
export const OBJECTIVE_LABEL: Record<Objective, string> = {
  min_sum: "大家都近",
  minimax: "沒人太遠",
};

const OBJECTIVES: { value: Objective; label: string }[] = [
  { value: "min_sum", label: OBJECTIVE_LABEL.min_sum },
  { value: "minimax", label: OBJECTIVE_LABEL.minimax },
];

export default function SolveControls(p: Props) {
  return (
    <div className="controls">
      <div className="shop-categories" role="group" aria-label="想去的種類">
        {SHOP_CATEGORIES.map((cat) => {
          const on = p.categories.includes(cat.id);
          return (
            <button
              key={cat.id}
              type="button"
              aria-pressed={on}
              className={on ? "on" : undefined}
              onClick={() => p.onToggleCategory(cat.id)}
            >
              {cat.label}
            </button>
          );
        })}
      </div>
      {p.categories.length === 0 && <p className="hint">先選想去的種類</p>}
      <div className="toggle" role="radiogroup" aria-label="集合點目標">
        {OBJECTIVES.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={p.objective === o.value}
            className={p.objective === o.value ? "on" : ""}
            onClick={() => p.onObjective(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
      <SpeedPicker speed={p.speed} onSpeed={p.onSpeed} />
      <button type="button" className="primary" disabled={!p.canSolve || p.solving} onClick={p.onSolve}>
        {p.solving ? "計算中…" : "找集合點"}
      </button>
    </div>
  );
}
