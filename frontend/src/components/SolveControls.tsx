import type { Objective } from "../types/api";
import type { Speed } from "./format";
import SpeedPicker from "./SpeedPicker";

interface Props {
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
  min_sum: "大家加起來最近",
  minimax: "不要有人特別遠",
};

const OBJECTIVES: { value: Objective; label: string }[] = [
  { value: "min_sum", label: OBJECTIVE_LABEL.min_sum },
  { value: "minimax", label: OBJECTIVE_LABEL.minimax },
];

export default function SolveControls(p: Props) {
  return (
    <div className="controls">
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
