import type { Player } from "./player";

/** Ticks the player from requestAnimationFrame, only while it is playing. Returns a stop function. */
export function driveWithRaf(player: Player): () => void {
  let raf = 0;
  const loop = () => {
    // `raf` stays non-zero during tick so the listener below does not schedule a second loop.
    player.tick(performance.now());
    raf = 0;
    if (player.status === "playing") raf = requestAnimationFrame(loop);
  };
  const unsubscribe = player.subscribe(() => {
    if (player.status === "playing" && raf === 0) raf = requestAnimationFrame(loop);
  });
  if (player.status === "playing") raf = requestAnimationFrame(loop);
  return () => {
    unsubscribe();
    if (raf !== 0) cancelAnimationFrame(raf);
  };
}
