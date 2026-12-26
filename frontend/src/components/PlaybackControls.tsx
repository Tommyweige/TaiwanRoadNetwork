import { useEffect, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import type { Player } from "../animation/player";

const TOGGLE_LABEL = { idle: "播放", playing: "暫停", paused: "繼續", finished: "播放" } as const;

export type StepMode = "node" | "segment";

function moveStep(player: Player, mode: StepMode, direction: 1 | -1): void {
  if (mode === "node") player.stepNode(direction);
  else if (direction > 0) player.stepForward();
  else player.stepBackward();
}

function ignoresPlaybackKey(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  if (typeof document !== "undefined" && document.querySelector("[role='dialog'][aria-modal='true']") !== null) {
    return true;
  }
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return true;
  if ((tag === "SUMMARY" || tag === "A") && (event.key === " " || event.key === "Spacebar")) return true;
  if (tag === "BUTTON" && (event.key === " " || event.key === "Spacebar")) return true;
  if (target.closest(".maplibregl-canvas-container, .maplibregl-map, [role='tablist'], [role='listbox']")) {
    return true;
  }
  return false;
}

export default function PlaybackControls({
  player,
  stepMode = "node",
  onSkipToEnd,
  drawingRoutes = false,
}: {
  player: Player;
  stepMode?: StepMode;
  onSkipToEnd?: () => void;
  /** The search has finished and the routes are still being drawn. */
  drawingRoutes?: boolean;
}) {
  const skipDisabled = player.status === "finished";
  const toggle = () => {
    const now = performance.now();
    if (player.status === "playing") player.pause(now);
    else player.play(now);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (ignoresPlaybackKey(event)) return;
      if (event.key === " " || event.key === "Spacebar") {
        event.preventDefault();
        const now = performance.now();
        if (player.status === "playing") player.pause(now);
        else player.play(now);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        moveStep(player, stepMode, 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        moveStep(player, stepMode, -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player, stepMode]);

  const stepLabel = `走過 ${player.timelineStep().toLocaleString()}／${player.timelineSteps().toLocaleString()} 個路口`;
  return (
    <div className="playback">
      <div className="buttons playback__primary">
        <button type="button" className="primary" onClick={toggle}>
          {player.status === "playing" ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
          {TOGGLE_LABEL[player.status]}
        </button>
        <button type="button" className="icon" aria-label="上一步" title="上一步" onClick={() => moveStep(player, stepMode, -1)}>
          <ChevronLeft size={18} aria-hidden />
        </button>
        <button type="button" className="icon" aria-label="下一步" title="下一步" onClick={() => moveStep(player, stepMode, 1)}>
          <ChevronRight size={18} aria-hidden />
        </button>
        <button type="button" onClick={() => player.restart(performance.now())}>
          重播
        </button>
        <button
          type="button"
          disabled={skipDisabled}
          onClick={() => {
            player.skipToEnd();
            onSkipToEnd?.();
          }}
        >
          看結果
        </button>
      </div>
      <div className="playback__progress">
        <input
          type="range"
          className="progress"
          aria-label="播放進度"
          min={0}
          max={1000}
          step={1}
          value={Math.round(player.progress * 1000)}
          style={{ "--progress-pct": `${Math.max(0, Math.min(100, player.progress * 100))}%` } as CSSProperties}
          onChange={(event) => player.seek(Number(event.target.value) / 1000)}
        />
        <span className="step-count">{stepLabel}</span>
      </div>
      {drawingRoutes && (
        <p className="hint" role="status">
          正在畫路線…
        </p>
      )}
    </div>
  );
}
