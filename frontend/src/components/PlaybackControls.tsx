import type { Player } from "../animation/player";
import { useTeachableDisabled } from "../coach/Teaching";

const TOGGLE_LABEL = { idle: "▶ 播放", playing: "❚❚ 暫停", paused: "▶ 繼續", finished: "▶ 播放" } as const;

export default function PlaybackControls({
  player,
  onSkipToEnd,
}: {
  player: Player;
  onSkipToEnd?: () => void;
}) {
  const skipDisabled = useTeachableDisabled(player.status === "finished");
  const toggle = () => {
    const now = performance.now();
    if (player.status === "playing") player.pause(now);
    else player.play(now);
  };
  const pct = Math.round(player.progress * 1000) / 10;
  return (
    <div className="playback">
      <div className="buttons">
        <button type="button" className="primary" onClick={toggle}>
          {TOGGLE_LABEL[player.status]}
        </button>
        <button type="button" className="icon" aria-label="上一步" title="上一步" onClick={() => player.stepBackward()}>
          ‹
        </button>
        <button type="button" className="icon" aria-label="下一步" title="下一步" onClick={() => player.stepForward()}>
          ›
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
      <div
        className="progress"
        role="progressbar"
        aria-label="播放進度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <div className="bar" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
