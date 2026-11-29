import { CoachTarget, TeachingEntry } from "../coach/Teaching";
import type { ChromeModel } from "./model";
import { AlgoBlock, Footnote, ModeBody, ModeSegments, PlaybackBlock, ResultBlock, SearchBlock, StaleBar } from "./sections";
import "./chrome.css";

/** Desktop chrome: a floating toolbar for mode and search, and a right inspector for the rest. */
export default function DesktopChrome({ model }: { model: ChromeModel }) {
  return (
    <>
      <div className="chrome-toolbar chrome-glass chrome-glass--thin" role="toolbar" aria-label="工具列">
        <CoachTarget id="mode">
          <ModeSegments model={model} />
        </CoachTarget>
        <CoachTarget id="search">
          <SearchBlock model={model} />
        </CoachTarget>
        <TeachingEntry />
      </div>
      <aside className="chrome-inspector chrome-glass chrome-glass--readable" aria-label="控制面板">
        <div className="chrome-scroll">
          <StaleBar model={model} />
          <ResultBlock model={model} />
          <ModeBody model={model} />
          <PlaybackBlock model={model} />
          <AlgoBlock model={model} />
          <Footnote model={model} />
        </div>
      </aside>
    </>
  );
}
