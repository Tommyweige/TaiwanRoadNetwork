import type { Objective } from "../types/api";
import { MAX_DURATION_S, MIN_DURATION_S } from "./format";

interface Props {
  objective: Objective;
  onObjective: (o: Objective) => void;
  durationText: string;
  onDurationText: (text: string) => void;
  canSolve: boolean;
  solving: boolean;
  onSolve: () => void;
}

const OBJECTIVES: { value: Objective; label: string }[] = [
  { value: "min_sum", label: "總距離最短" },
  { value: "minimax", label: "最遠那位最短" },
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
      <button type="button" className="primary" disabled={!p.canSolve || p.solving} onClick={p.onSolve}>
        {p.solving ? "計算中…" : "找集合點"}
      </button>
    </div>
  );
}
