import { useEffect, useRef, useState } from "react";
import { ChevronDown, Flag, Route, Users } from "lucide-react";
import { destinationName } from "../components/destination";
import { farthestFriend, rankFriends, routeView } from "../components/resultView";
import { meetingTitle } from "../map/routeGeometry";
import type { AppleModel } from "./model";
import { AlgoBlock, Footnote, ModeBody, ModeSegments, PlaybackBlock, ResultBlock, SearchBlock, StaleBar } from "./sections";

const TABS: { value: AppleModel["mode"]; label: string; Icon: typeof Users }[] = [
  { value: "meeting", label: "找集合點", Icon: Users },
  { value: "route", label: "A→B 路線", Icon: Route },
  { value: "fixed", label: "到指定地點", Icon: Flag },
];

function compactParts(m: AppleModel): { title: string; who: string; time: string } {
  if (m.isRoute && m.routeResult) {
    const view = routeView(m.routeResult);
    return { title: "路線", who: view.distanceText, time: view.driveText };
  }
  const result = m.shownResult;
  if (!result) return { title: "結果", who: "", time: "" };
  const title = m.isFixed ? destinationName(m.destination) : meetingTitle(result);
  const who = farthestFriend(result) ?? rankFriends(result)[0];
  return { title, who: who?.name ?? "", time: who?.driveText ?? "" };
}

function CompactResult({ m }: { m: AppleModel }) {
  const [open, setOpen] = useState(false);
  const runId = m.run?.result.run_id ?? null;
  useEffect(() => {
    setOpen(false);
  }, [runId]);

  if (!m.run || !m.shownResult) return null;
  if (!m.finished || (m.isRoute && !m.routeResult)) return <ResultBlock m={m} />;

  const parts = compactParts(m);
  return (
    <div ref={m.resultRef} className={open ? "proto-b-result is-open" : "proto-b-result"}>
      <button type="button" className="proto-b-summary" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <span className="proto-b-summary__title">{parts.title}</span>
        {parts.who && <span className="proto-b-summary__who">{parts.who}</span>}
        {parts.time && <span className="proto-b-summary__time">{parts.time}</span>}
        <ChevronDown size={18} aria-hidden className="proto-b-summary__chevron" />
      </button>
      <div className="proto-b-result__full">
        <div>
          <ResultBlock m={m} attachRef={false} />
          <AlgoBlock m={m} />
        </div>
      </div>
    </div>
  );
}

function LayersSlot({ onHost }: { onHost: (el: HTMLElement | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onHost(ref.current);
    return () => onHost(null);
  }, [onHost]);
  return <div ref={ref} className="proto-b-capsule__layers" />;
}

function TabBar({ m }: { m: AppleModel }) {
  return (
    <div className="proto-b-tabs proto-glass proto-glass--thin" role="tablist" aria-label="模式">
      {TABS.map((t) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={m.mode === t.value}
          className={m.mode === t.value ? "is-selected" : undefined}
          onClick={() => m.onMode(t.value)}
        >
          <t.Icon size={20} aria-hidden />
          <span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

/** 乙：floating bars, no resting panel. Accent blue. */
export default function VariantB({
  m,
  isPhone,
  onLayersHost,
}: {
  m: AppleModel;
  isPhone: boolean;
  onLayersHost: (el: HTMLElement | null) => void;
}) {
  if (!isPhone) {
    return (
      <div className="proto proto-b">
        <div className="proto-b-toolbar proto-glass proto-glass--thin">
          <ModeSegments m={m} />
          <SearchBlock m={m} />
        </div>
        <aside className="proto-b-inspector proto-glass proto-glass--readable">
          <div className="proto-scroll">
            <StaleBar m={m} />
            <ModeBody m={m} />
            <PlaybackBlock m={m} />
            <ResultBlock m={m} />
            <AlgoBlock m={m} />
            <Footnote m={m} />
          </div>
        </aside>
      </div>
    );
  }
  return (
    <div className="proto proto-b">
      <div className="proto-b-capsule proto-glass proto-glass--thin">
        <SearchBlock m={m} />
        <LayersSlot onHost={onLayersHost} />
      </div>
      <section className="proto-b-card proto-glass proto-glass--readable">
        <div className="proto-scroll">
          <StaleBar m={m} />
          <ModeBody m={m} />
          <PlaybackBlock m={m} />
          <CompactResult m={m} />
          <Footnote m={m} />
        </div>
      </section>
      <TabBar m={m} />
    </div>
  );
}
