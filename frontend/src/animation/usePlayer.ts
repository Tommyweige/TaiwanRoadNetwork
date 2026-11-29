import { useEffect, useReducer, useRef } from "react";
import type { Player } from "./player";
import { driveWithRaf } from "./rafDriver";
import { shouldEmitUiUpdate, UI_UPDATE_MS } from "./uiThrottle";

/** Re-renders on player changes, throttled while playing so React stays off the critical path. */
export function usePlayer(player: Player | null): void {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const lastUiMs = useRef(0);
  const lastStatus = useRef<Player["status"] | null>(null);
  useEffect(() => {
    if (!player) return;
    lastStatus.current = player.status;
    const onPlayer = () => {
      const status = player.status;
      const statusChanged = status !== lastStatus.current;
      lastStatus.current = status;
      const now = performance.now();
      if (status === "playing" && !statusChanged && !shouldEmitUiUpdate(lastUiMs.current, now)) return;
      lastUiMs.current = now;
      rerender();
    };
    const unsubscribe = player.subscribe(onPlayer);
    const stop = driveWithRaf(player);
    return () => {
      stop();
      unsubscribe();
    };
  }, [player]);
}

export { UI_UPDATE_MS };
