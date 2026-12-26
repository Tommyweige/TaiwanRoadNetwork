import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, ShieldCheck, Users, UtensilsCrossed, X } from "lucide-react";
import { DEMO_PRESETS, type DemoPreset } from "./demoPresets";
import { useDialogFocus } from "./useDialogFocus";

const SEEN_ONBOARDING_KEY = "trn.seen-onboarding";

export function hasSeenOnboarding(): boolean {
  try {
    return localStorage.getItem(SEEN_ONBOARDING_KEY) === "1";
  } catch {
    return true;
  }
}

export function markOnboardingSeen(): void {
  try {
    localStorage.setItem(SEEN_ONBOARDING_KEY, "1");
  } catch {
    // Private mode can block storage; close still applies for this mount.
  }
}

const TOTAL_CARDS = 4;

/** Flippable, swipeable 4-card onboarding walkthrough shown once on first visit. */
export default function OnboardingCards({
  open,
  onClose,
  onLoadDemo,
}: {
  open: boolean;
  onClose: () => void;
  onLoadDemo: (preset: DemoPreset) => void;
}) {
  const [step, setStep] = useState(0);
  const swipeStartX = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, dialogRef);

  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === "ArrowRight") {
        event.stopPropagation();
        setStep((prev) => Math.min(TOTAL_CARDS - 1, prev + 1));
      } else if (event.key === "ArrowLeft") {
        event.stopPropagation();
        setStep((prev) => Math.max(0, prev - 1));
      } else if (event.key === " " || event.key === "Spacebar") {
        event.stopPropagation();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const isFirst = step === 0;
  const isLast = step === TOTAL_CARDS - 1;

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    swipeStartX.current = event.clientX;
  };
  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (swipeStartX.current === null) return;
    const dx = event.clientX - swipeStartX.current;
    swipeStartX.current = null;
    if (Math.abs(dx) < 48) return;
    if (dx < 0) setStep((prev) => Math.min(TOTAL_CARDS - 1, prev + 1));
    else setStep((prev) => Math.max(0, prev - 1));
  };

  return (
    <div
      className="onboarding-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="onboarding-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        tabIndex={-1}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
      >
        <div className="onboarding-top">
          <span className="onboarding-step">
            {step + 1} / {TOTAL_CARDS}
          </span>
          <button
            type="button"
            className="onboarding-skip"
            aria-label={isLast ? "關閉說明" : "跳過說明"}
            onClick={onClose}
          >
            {isLast ? (
              <X size={18} aria-hidden />
            ) : (
              <span>跳過</span>
            )}
          </button>
        </div>

        <div className="onboarding-stage">
          {step === 0 && (
            <div className="onboarding-card">
              <div className="onboarding-visual onboarding-visual--image">
                <img src="/og-image.jpg" alt="三條台北路線匯聚到集合點與附近火鍋店的畫面" />
              </div>
              <h2 id="onboarding-title">沿真實道路，找出折衷集合點</h2>
              <p>
                不是地圖上的直線中點，而是沿著台灣真實道路算出對每個人都折衷的聚餐區。目前以平均時速 40 公里粗估，未含即時路況。
              </p>
            </div>
          )}

          {step === 1 && (
            <div className="onboarding-card">
              <div className="onboarding-visual onboarding-visual--mock" aria-hidden="true">
                <div className="ob-chips">
                  <span className="ob-chip is-on">火鍋</span>
                  <span className="ob-chip is-on">燒肉</span>
                  <span className="ob-chip">咖啡廳</span>
                  <span className="ob-chip">便利商店</span>
                  <span className="ob-chip">餐廳</span>
                </div>
                <div className="ob-shop">
                  <strong>Mo-Mo Paradise 台北衡陽牧場</strong>
                  <span>最遠 11 分鐘 · 台北 2 分鐘 / 松山 10 分鐘 / 板橋 11 分鐘</span>
                </div>
                <div className="ob-shop is-dim">
                  <strong>旺角石頭火鍋</strong>
                  <span>最遠 12 分鐘 · 平均 8 分鐘 · 總距 15.1 公里</span>
                </div>
              </div>
              <h2 id="onboarding-title">
                <UtensilsCrossed size={18} className="onboarding-inline-icon" aria-hidden />
                順便挑好附近店家，一鍵貼 LINE
              </h2>
              <p>
                一次找回最多 30 間真實店家，支援多選類別與分頁瀏覽，並自動濾掉手搖飲、包裹櫃等雜訊；點開就能直接開啟 Google 地圖分店卡片。
              </p>
            </div>
          )}

          {step === 2 && (
            <div className="onboarding-card">
              <div className="onboarding-visual onboarding-visual--mock" aria-hidden="true">
                <div className="ob-room-head">
                  <Users size={14} />
                  <span>房間 0428</span>
                  <span className="ob-room-tag">12 小時自動過期</span>
                </div>
                <div className="ob-members">
                  <span className="ob-member">
                    <i style={{ background: "#00C3D0" }} /> 奶龍
                  </span>
                  <span className="ob-member">
                    <i style={{ background: "#FF8D28" }} /> 牛來
                  </span>
                  <span className="ob-member">
                    <i style={{ background: "#FF2D55" }} /> 圓頭耄耋
                  </span>
                  <span className="ob-member">
                    <i style={{ background: "#6155F5" }} /> 派大星
                  </span>
                </div>
                <p className="ob-privacy">
                  <ShieldCheck size={14} />
                  <span>免登入、不長期留存定位紀錄；離線自動清除，房主也能切換「僅限 GPS」模式。</span>
                </p>
              </div>
              <h2 id="onboarding-title">最多 20 人，開房一起看地圖</h2>
              <p>
                開一個 4 位數房間把連結丟進群組，每人各自移動自己的位置；超過 10 人時路線自動轉成柔和灰線，滑過或點選圓點就能高亮。
              </p>
            </div>
          )}

          {step === 3 && (
            <div className="onboarding-card">
              <h2 id="onboarding-title">先試一組範例，3 秒看效果</h2>
              <p className="onboarding-lead">不用找朋友、不用給 GPS，點一張直接幫你算好路線跟附近店家：</p>
              <div className="demo-cards" role="group" aria-label="範例情境">
                {DEMO_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="demo-card"
                    onClick={() => {
                      onClose();
                      onLoadDemo(preset);
                    }}
                  >
                    <span className="demo-card__text">
                      <span className="demo-card__title">{preset.title}</span>
                      <span className="demo-card__sub">{preset.subtitle}</span>
                    </span>
                    <ArrowUpRight size={15} className="demo-card__arrow" aria-hidden />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="onboarding-footer">
          <button
            type="button"
            className="onboarding-nav"
            disabled={isFirst}
            onClick={() => setStep((prev) => Math.max(0, prev - 1))}
          >
            <ArrowLeft size={15} aria-hidden />
            上一頁
          </button>

          <div className="onboarding-dots" role="tablist" aria-label="說明頁數">
            {Array.from({ length: TOTAL_CARDS }, (_, idx) => (
              <button
                key={idx}
                type="button"
                role="tab"
                aria-selected={idx === step}
                aria-label={`第 ${idx + 1} 頁`}
                className={`onboarding-dot${idx === step ? " is-active" : ""}`}
                onClick={() => setStep(idx)}
              />
            ))}
          </div>

          {isLast ? (
            <button type="button" className="onboarding-next is-finish" onClick={onClose}>
              開始使用
            </button>
          ) : (
            <button
              type="button"
              className="onboarding-next"
              onClick={() => setStep((prev) => Math.min(TOTAL_CARDS - 1, prev + 1))}
            >
              下一步
              <ArrowRight size={15} aria-hidden />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
