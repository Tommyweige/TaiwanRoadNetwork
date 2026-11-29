import type { Objective } from "../types/api";
import { CoachTarget, useTeachableDisabled } from "../coach/Teaching";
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

const OBJECTIVES: { value: Objective; label: string }[] = [
  { value: "min_sum", label: "總距離最短" },
  { value: "minimax", label: "最遠那位最短" },
];

export default function SolveControls(p: Props) {
  const solveDisabled = useTeachableDisabled(!p.canSolve || p.solving);
  return (
    <div className="controls">
      <CoachTarget id="objective">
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
      </CoachTarget>
      <SpeedPicker speed={p.speed} onSpeed={p.onSpeed} />
      <CoachTarget id="solve">
        <button type="button" className="primary" disabled={solveDisabled} onClick={p.onSolve}>
          {p.solving ? "計算中…" : "找集合點"}
        </button>
      </CoachTarget>
    </div>
  );
}
