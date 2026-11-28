import type { AppleModel } from "./model";
import {
  AlgoBlock,
  Footnote,
  ModeBody,
  ModeSegments,
  PlaybackBlock,
  ResultBlock,
  SearchBlock,
  StaleBar,
  modeLabel,
} from "./sections";

/** 丙： solid split, no glass. Accent warm orange. */
export default function VariantC({ m, isPhone }: { m: AppleModel; isPhone: boolean }) {
  return (
    <aside className="proto proto-c proto-c-panel">
      <div className="proto-c-sticky">
        {!isPhone && <h1 className="proto-large-title">{modeLabel(m.mode)}</h1>}
        <ModeSegments m={m} className="proto-underline" />
      </div>
      <div className="proto-scroll proto-scroll--plain">
        <ResultBlock m={m} hero={isPhone} />
        <SearchBlock m={m} />
        <StaleBar m={m} />
        <ModeBody m={m} />
        <PlaybackBlock m={m} />
        <AlgoBlock m={m} />
        <Footnote m={m} />
      </div>
    </aside>
  );
}
