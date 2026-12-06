import type { ChromeModel } from "./model";
import { AlgoBlock, Footnote, Lead, ModeBody, ModeSegments, PlaybackBlock, ResultBlock, RoomBlock, SearchBlock, StaleBar } from "./sections";
import "./chrome.css";

/** Desktop chrome: a floating toolbar for mode and search, and a right inspector for the rest. */
export default function DesktopChrome({
  model,
  open,
  onToggle,
}: {
  model: ChromeModel;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <div
        className={
          open
            ? "chrome-toolbar chrome-glass chrome-glass--thin"
            : "chrome-toolbar chrome-glass chrome-glass--thin is-panel-collapsed"
        }
        role="toolbar"
        aria-label="工具列"
      >
        {!open && (
          <button type="button" className="chrome-panel-toggle" aria-expanded={false} onClick={onToggle}>
            展開控制面板
          </button>
        )}
        <ModeSegments model={model} />
        <SearchBlock model={model} />
        {/* The panel is folded away: its warning or error still has to be readable. */}
        {!open && (model.summaryLine || model.error) && (
          <p className="warn chrome-collapsed-alert" role="alert">
            {model.summaryLine ?? model.error}
          </p>
        )}
      </div>
      {open ? (
        <aside id="desktop-inspector" className="chrome-inspector chrome-glass chrome-glass--readable" aria-label="控制面板">
          <button
            type="button"
            className="chrome-inspector__toggle"
            aria-expanded={true}
            aria-controls="desktop-inspector"
            onClick={onToggle}
          >
            收合控制面板
          </button>
          <div className="chrome-scroll">
            <Lead model={model} phone={false} />
            <StaleBar model={model} />
            <ResultBlock model={model} />
            <ModeBody model={model} />
            <PlaybackBlock model={model} />
            <AlgoBlock model={model} />
            <Footnote model={model} />
            <RoomBlock model={model} />
          </div>
        </aside>
      ) : null}
    </>
  );
}
