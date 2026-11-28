import GlassSheet from "./GlassSheet";
import type { AppleModel } from "./model";
import { AlgoBlock, Footnote, ModeBody, ModeSegments, PlaybackBlock, ResultBlock, SearchBlock, StaleBar } from "./sections";

function Panel({ m }: { m: AppleModel }) {
  return (
    <>
      <SearchBlock m={m} />
      <StaleBar m={m} />
      <ResultBlock m={m} />
      <ModeBody m={m} />
      <PlaybackBlock m={m} />
      <AlgoBlock m={m} />
      <Footnote m={m} />
    </>
  );
}

/** 甲：frosted sidebar on desktop, 3-detent glass sheet on phone. Accent cyan. */
export default function VariantA({ m, isPhone }: { m: AppleModel; isPhone: boolean }) {
  if (!isPhone) {
    return (
      <aside className="proto proto-a proto-a-side proto-glass">
        <div className="proto-a-bar">
          <ModeSegments m={m} />
        </div>
        <div className="proto-scroll">
          <Panel m={m} />
        </div>
      </aside>
    );
  }
  return (
    <div className="proto proto-a">
      <GlassSheet size={m.sheetSize} onAction={m.onSheet} summary={m.summary}>
        <div className="proto-a-bar">
          <ModeSegments m={m} />
        </div>
        <div className="proto-scroll">
          <Panel m={m} />
        </div>
      </GlassSheet>
    </div>
  );
}
