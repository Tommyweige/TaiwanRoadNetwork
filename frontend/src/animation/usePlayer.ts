import { useEffect, useReducer } from "react";
import type { Player } from "./player";
import { driveWithRaf } from "./rafDriver";

/** Re-renders on every player change and drives it from requestAnimationFrame. */
export function usePlayer(player: Player | null): void {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!player) return;
    const unsubscribe = player.subscribe(rerender);
    const stop = driveWithRaf(player);
    return () => {
      stop();
      unsubscribe();
    };
  }, [player]);
}
