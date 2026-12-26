import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { DEMO_PRESETS, type DemoPreset } from "./demoPresets";

/** One-click scenario cards for first-time visitors, paired with a concise privacy reassurance line. */
export default function DemoCards({
  onSelect,
  disabled = false,
}: {
  onSelect: (preset: DemoPreset) => void;
  disabled?: boolean;
}) {
  return (
    <div className="demo-section">
      <p className="demo-section__label">先試一組範例，不用找人就能看效果</p>
      <div className="demo-cards" role="group" aria-label="範例情境">
        {DEMO_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="demo-card"
            disabled={disabled}
            onClick={() => onSelect(preset)}
          >
            <span className="demo-card__text">
              <span className="demo-card__title">{preset.title}</span>
              <span className="demo-card__sub">{preset.subtitle}</span>
            </span>
            <ArrowUpRight size={15} className="demo-card__arrow" aria-hidden />
          </button>
        ))}
      </div>
      <p className="privacy-line">
        <ShieldCheck size={14} aria-hidden />
        <span>免登入・不儲存定位紀錄・房間 12 小時自動過期。不開 GPS 也能直接搜尋或點地圖。</span>
      </p>
    </div>
  );
}
