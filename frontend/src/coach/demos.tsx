import type { ReactNode } from "react";
import type { DemoKind } from "./lessons";

/** A looping picture of the gesture. The sentence next to it is the explanation. */
export function CoachDemo({ kind, title }: { kind: DemoKind; title: string }) {
  return (
    <div className={`coach-demo coach-demo--${kind}`} role="img" aria-label={`用法動畫：${title}`}>
      {scene(kind, title)}
    </div>
  );
}

function scene(kind: DemoKind, title: string): ReactNode {
  switch (kind) {
    case "tabs":
      return (
        <div className="coach-tabs">
          <span className="coach-tabs__pill" />
          <span>找集合點</span>
          <span>A→B</span>
          <span>指定地點</span>
        </div>
      );
    case "search":
      return (
        <div className="coach-search">
          <span className="coach-search__tag">朋友</span>
          <span className="coach-search__query">台北101</span>
        </div>
      );
    case "map":
      return (
        <div className="coach-stage">
          <span className="coach-tap" />
          <span className="coach-pin">朋友</span>
        </div>
      );
    case "rename":
      return (
        <div className="coach-rename">
          <span className="coach-rename__a">朋友A</span>
          <span className="coach-rename__b">小明</span>
          <span className="coach-rename__remove">移除</span>
        </div>
      );
    case "objective":
      return (
        <div className="coach-radios">
          <span className="coach-radios__thumb" />
          <span>總距離最短</span>
          <span>最遠那位最短</span>
        </div>
      );
    case "speed":
      return (
        <div className="coach-radios coach-radios--three">
          <span className="coach-radios__thumb" />
          <span>慢</span>
          <span>標準</span>
          <span>快</span>
        </div>
      );
    case "press":
      return <span className="coach-press">{title}</span>;
    case "playback":
      return (
        <div className="coach-play">
          <span className="coach-play__go">播放</span>
          <span className="coach-play__pause">暫停</span>
          <span className="coach-play__track">
            <span className="coach-play__bar" />
          </span>
        </div>
      );
    case "sheet":
      return (
        <div className="coach-sheet">
          <span className="coach-sheet__card">
            <span className="coach-sheet__handle" />
            面板
          </span>
        </div>
      );
    case "swap":
      return (
        <div className="coach-swap">
          <span className="coach-swap__a">起點</span>
          <span className="coach-swap__b">終點</span>
        </div>
      );
    case "pin":
      return (
        <div className="coach-stage">
          <span className="coach-pin">目的地</span>
        </div>
      );
    case "zoom":
      return <span className="coach-zoom">放大</span>;
    case "locate":
      return (
        <div className="coach-stage">
          <span className="coach-locate" />
          <span className="coach-pin coach-pin--locate">朋友</span>
        </div>
      );
    case "layers":
      return (
        <div className="coach-layers">
          <span className="coach-layers__box" />
          <span>道路</span>
        </div>
      );
    case "expand":
      return (
        <div className="coach-expand">
          <span>集合點</span>
          <span className="coach-expand__more">道路距離</span>
        </div>
      );
    case "credit":
      return <span className="coach-credit">© OpenStreetMap</span>;
  }
}
