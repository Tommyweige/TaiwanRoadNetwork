import { SPEEDS, type Speed } from "./format";

interface Props {
  speed: Speed;
  onSpeed: (s: Speed) => void;
}

export default function SpeedPicker({ speed, onSpeed }: Props) {
  return (
    <div className="speed">
      <span className="speed-label">動畫速度</span>
      <div className="toggle" role="radiogroup" aria-label="動畫速度">
        {SPEEDS.map((s) => (
          <button
            key={s.value}
            type="button"
            role="radio"
            aria-checked={speed === s.value}
            className={speed === s.value ? "on" : ""}
            onClick={() => onSpeed(s.value)}
          >
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}
