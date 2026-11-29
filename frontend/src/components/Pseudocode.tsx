import type { PlayerStatus } from "../animation/player";
import { activePseudocode, PSEUDOCODE } from "./teaching";

/** Collapsible textbook sketch of Dijkstra. The current lines follow the playback position. */
export default function Pseudocode({ progress, status }: { progress: number; status: PlayerStatus }) {
  const active = new Set(activePseudocode(progress, status));
  return (
    <details className="pseudocode">
      <summary>虛擬碼</summary>
      <ol>
        {PSEUDOCODE.map((line) => (
          <li key={line.id} aria-current={active.has(line.id) ? "step" : undefined}>
            {line.text}
          </li>
        ))}
      </ol>
    </details>
  );
}
