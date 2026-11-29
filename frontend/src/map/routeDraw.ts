/** True while the search is over and the route draw-on still has time left to run. */
export function shouldAnnounceRouteDraw(finished: boolean, reveal: number, revealMs: number): boolean {
  return finished && reveal < 1 && revealMs > 0;
}
