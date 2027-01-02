import { Fragment, useEffect, useState } from "react";
import { Check, Navigation, Share } from "lucide-react";
import { selectedPointLabel } from "../map/pointLabel";
import { schemeRouteColor, useColorScheme } from "../theme";
import type { SolveOk } from "../types/api";
import { formatCoord, formatKm, formatLocation, formatMeters, formatMs } from "./format";
import {
  allDriveTimesSummary,
  cleanNotes,
  driveTimeText,
  formatDurationSeconds,
  hasAllRealDurations,
  hasFiniteDuration,
  hasRealDuration,
  hasScooterFriend,
  modeSpeedKmh,
  rankFriends,
  travelImbalanceHint,
} from "./resultView";
import { useGooglePlaceId } from "./useGooglePlaceId";

const COMPACT_RANKED_THRESHOLD = 8;
const COMPACT_FARTHEST_COUNT = 3;

/** Shares the place with the system sheet, or copies the link where there is none. */
export async function sharePlace(
  title: string,
  text: string,
  url: string,
): Promise<"shared" | "copied" | "failed" | "aborted"> {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "aborted";
    }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    return "copied";
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = `${text}\n${url}`;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok ? "copied" : "failed";
    } catch {
      return "failed";
    }
  }
}

export default function ResultPanel({
  result,
  title = "集合點",
  objective,
  compareText,
  ownFriendId = null,
  highlightedFriendId = null,
  onHighlightFriend,
}: {
  result: SolveOk;
  title?: string;
  objective?: "min_sum" | "minimax";
  compareText?: string | null;
  ownFriendId?: string | null;
  highlightedFriendId?: string | null;
  onHighlightFriend?: (id: string | null) => void;
}) {
  const scheme = useColorScheme();
  const [shareStatus, setShareStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [showAllRanked, setShowAllRanked] = useState(false);
  const [pinnedFriendId, setPinnedFriendId] = useState<string | null>(null);

  useEffect(() => {
    setShowAllRanked(false);
    setPinnedFriendId(null);
  }, [result.run_id]);

  useEffect(() => {
    if (shareStatus === "idle") return;
    const timer = window.setTimeout(() => setShareStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [shareStatus]);

  const m = result.meeting;
  const ranked = rankFriends(result);
  const allHaveDur = hasAllRealDurations(result);
  const metricOf = (f: (typeof ranked)[number]) =>
    allHaveDur ? (f.duration_s as number) : f.distance_m;
  const minMetric = ranked[0] ? metricOf(ranked[0]) : 0;
  const maxMetric = ranked[ranked.length - 1]
    ? metricOf(ranked[ranked.length - 1]!)
    : Math.max(allHaveDur ? (result.max_duration_s ?? 1) : result.max_distance_m, 1);
  const barScale = Math.max(maxMetric, 1);
  const avgMetric =
    ranked.length > 0 ? ranked.reduce((sum, f) => sum + metricOf(f), 0) / ranked.length : 0;
  const avgPct = ranked.length >= 2 ? Math.min(96, Math.max(4, (avgMetric / barScale) * 100)) : null;
  const hasDur = hasRealDuration(result);
  const effectiveDurS = (f: (typeof result.friends)[number]) =>
    hasFiniteDuration(f.duration_s)
      ? f.duration_s
      : (f.distance_m / 1000 / modeSpeedKmh(f.mode === "scooter" ? "scooter" : "car")) * 3600;
  const avgDurS =
    result.friends.length > 0
      ? result.friends.reduce((sum, f) => sum + effectiveDurS(f), 0) / result.friends.length
      : null;
  const avgMin =
    ranked.length >= 2 && avgDurS !== null ? Math.max(1, Math.round(avgDurS / 60)) : null;
  const minDurS = allHaveDur ? Math.min(...result.friends.map((f) => f.duration_s as number)) : null;
  const maxDurS = allHaveDur ? Math.max(...result.friends.map((f) => f.duration_s as number)) : null;
  const minMin = (
    minDurS !== null
      ? formatDurationSeconds(minDurS)
      : (ranked[0]?.driveText ?? driveTimeText(result.max_distance_m))
  ).replace(/^約\s*/, "");
  const maxMin = (
    maxDurS !== null
      ? formatDurationSeconds(maxDurS)
      : (ranked[ranked.length - 1]?.driveText ?? driveTimeText(result.max_distance_m))
  ).replace(/^約\s*/, "");
  const isCompactable = ranked.length > COMPACT_RANKED_THRESHOLD;
  const displayedRanked =
    !isCompactable || showAllRanked
      ? ranked
      : ranked.filter(
          (f, idx) =>
            idx >= ranked.length - COMPACT_FARTHEST_COUNT ||
            (ownFriendId !== null && f.friend_id === ownFriendId) ||
            (highlightedFriendId !== null && f.friend_id === highlightedFriendId),
        );
  const hiddenCount = ranked.length - displayedRanked.length;

  const imbalance =
    title === "集合點" && objective !== undefined ? travelImbalanceHint(result, objective) : null;
  const placeName = m.name ? m.name : formatLocation(m.county, m.district);
  const headingTitle = `${title}：${placeName}`;
  const locationText = formatLocation(m.county, m.district);
  const googlePlaceId = useGooglePlaceId(m);
  const href = selectedPointLabel({ ...m, googlePlaceId }).href;
  const who = allDriveTimesSummary(result);
  const mixedMode = hasScooterFriend(result);
  const farthest = ranked.find((f) => f.farthest) ?? ranked[ranked.length - 1];
  const farthestVerb = farthest?.mode === "scooter" ? "騎車" : "開車";
  const farthestTime = farthest ? farthest.driveText : driveTimeText(result.max_distance_m);

  return (
    <section className="result">
      <div className="result-hero">
        <h2 className="result-hero__title">
          <span className="sr-only">{title}：</span>
          <span className="result-hero__place">{placeName}</span>
        </h2>
        <p className="result-hero__summary">
          {m.name && <span className="result-hero__loc">{locationText}</span>}
          <span className="result-hero__stats">
            <span className="nowrap">最遠{mixedMode ? farthestVerb : "開車"}{farthestTime}</span>
            {" · "}
            <span className="nowrap">總距離 {formatKm(result.total_distance_m)}</span>
          </span>
        </p>
        <div className="result-hero__actions">
          <a className="result-hero__nav" href={href} target="_blank" rel="noopener noreferrer">
            <Navigation size={15} aria-hidden />
            Google 地圖導航
          </a>
          <button
            type="button"
            className="result-hero__share"
            aria-label="分享"
            title="分享給朋友"
            onClick={() => {
              void sharePlace(headingTitle, who ? `${headingTitle}（${who}）` : headingTitle, href).then(
                (outcome) => {
                  if (outcome === "copied") setShareStatus("copied");
                  else if (outcome === "failed") setShareStatus("failed");
                },
              );
            }}
          >
            {shareStatus === "copied" ? <Check size={15} aria-hidden /> : <Share size={15} aria-hidden />}
            <span>{shareStatus === "copied" ? "已複製" : "分享"}</span>
          </button>
          {shareStatus !== "idle" && (
            <span className="result-hero__copied" role="status">
              {shareStatus === "copied" ? "已複製連結，可貼到 LINE" : "複製失敗"}
            </span>
          )}
        </div>
        {compareText && <p className="muted compare result-hero__inline-note">{compareText}</p>}
        {imbalance && <p className="warn result-hero__inline-note">{imbalance}</p>}
      </div>
      {ranked.length > 0 && (
        <div className="result-legs-card">
          <div className="result-legs-header">
            <span className="result-legs-header__title">大家的車程比較</span>
            {avgMin !== null && <span className="result-legs-header__avg">刻度為平均 {avgMin} 分</span>}
          </div>
          {isCompactable && (
            <div className="result-legs-dist">
              <p className="result-legs-dist__text">
                最短 {minMin} · 平均 {avgMin ?? 1} 分鐘 · 最遠 {maxMin}
              </p>
              <div className="result-legs-dist__track" aria-hidden="true">
                {avgPct !== null && (
                  <span className="result-legs-dist__avg" style={{ left: `${avgPct.toFixed(1)}%` }} />
                )}
                {ranked.map((f) => {
                  const [r, g, b] = schemeRouteColor(f.color, scheme);
                  const pct = Math.max(2, Math.min(98, (metricOf(f) / barScale) * 100));
                  const active = highlightedFriendId === f.friend_id;
                  return (
                    <span
                      key={f.friend_id}
                      className={`result-legs-dist__dot${active ? " is-active" : ""}`}
                      style={{ left: `${pct.toFixed(1)}%`, background: `rgb(${r}, ${g}, ${b})` }}
                    />
                  );
                })}
              </div>
            </div>
          )}
          <ol className="ranked result-legs">
            {displayedRanked.map((f) => {
              const [r, g, b] = schemeRouteColor(f.color, scheme);
              const color = `rgb(${r}, ${g}, ${b})`;
              const isNearest = ranked.length >= 2 && metricOf(f) === minMetric;
              const pct = Math.max(4, Math.min(100, (metricOf(f) / barScale) * 100));
              const isHighlighted = highlightedFriendId === f.friend_id;
              const isPinned = pinnedFriendId === f.friend_id;
              return (
                <li key={f.friend_id} className={isHighlighted ? "is-highlighted" : undefined}>
                  <button
                    type="button"
                    className="ranked__btn"
                    aria-pressed={isPinned}
                    onMouseEnter={() => {
                      if (pinnedFriendId === null) onHighlightFriend?.(f.friend_id);
                    }}
                    onMouseLeave={() => {
                      if (pinnedFriendId === null) onHighlightFriend?.(null);
                    }}
                    onFocus={() => {
                      if (pinnedFriendId === null) onHighlightFriend?.(f.friend_id);
                    }}
                    onBlur={() => {
                      if (pinnedFriendId === null) onHighlightFriend?.(null);
                    }}
                    onClick={() => {
                      const next = isPinned ? null : f.friend_id;
                      setPinnedFriendId(next);
                      onHighlightFriend?.(next);
                    }}
                  >
                    <div className="ranked__top">
                      <span className="swatch" style={{ background: color }} aria-hidden />
                      <span className="ranked__name">
                        <strong>{f.name}</strong>
                        {f.mode === "scooter" && <span className="tag">機車</span>}
                        {ranked.length >= 2 && f.farthest && <span className="tag tag--amber">最遠</span>}
                        {objective === "min_sum" && isNearest && !f.farthest && <span className="tag tag--jade">最近</span>}
                      </span>
                      <span className="ranked__metric">
                        <span className="ranked__drive">{f.mode === "scooter" ? "騎車" : "開車"}{f.driveText}</span>
                        <span className="ranked__dist muted">{f.distanceText}</span>
                      </span>
                    </div>
                    <div className="ranked__bar-track" aria-hidden="true">
                      <div
                        className="ranked__bar-fill"
                        style={{ width: `${pct.toFixed(1)}%`, background: color }}
                      />
                      {avgPct !== null && (
                        <span className="ranked__bar-avg" style={{ left: `${avgPct.toFixed(1)}%` }} />
                      )}
                    </div>
                    {f.snapNote && <span className="ranked__note muted">{f.snapNote}</span>}
                  </button>
                </li>
              );
            })}
          </ol>
          {isCompactable && (
            <button
              type="button"
              className="link result-legs__toggle"
              aria-expanded={showAllRanked}
              onClick={() => setShowAllRanked((prev) => !prev)}
            >
              {showAllRanked ? "收合名單" : `展開全部 ${ranked.length} 位（還有 ${hiddenCount} 位）`}
            </button>
          )}
          <p className="hint result-legs__caption">
            {ranked.length > 10
              ? hasDur
                ? "超過 10 位時路線先以柔和灰線顯示，移到或點選名字可高亮路線。時間依道路等級均速粗估，供比較參考；實際導航請以 Google 地圖為準。"
                : "超過 10 位時路線先以柔和灰線顯示，移到或點選名字可高亮路線。時間以平均時速 40 公里粗估。"
              : hasDur
                ? "時間依道路等級均速粗估，供比較誰較遠參考；實際導航與即時路況請以 Google 地圖為準"
                : "開車時間以平均時速 40 公里粗估，不是導航時間"}
          </p>
        </div>
      )}
    </section>
  );
}

/** Quiet methodological notes rendered below the shop list so hero & comparison stay crisp. */
export function ResultNotes({ result }: { result: SolveOk }): JSX.Element | null {
  const notes = cleanNotes(result.notes);
  if (!result.tie_note && notes.length === 0) return null;
  return (
    <div className="result-hero__notes">
      {result.tie_note && <p className="note">{result.tie_note}</p>}
      {notes.map((n, i) => (
        <p key={i} className="note">
          {n}
        </p>
      ))}
    </div>
  );
}

export function MeetingDetails({ result }: { result: SolveOk }): JSX.Element {
  return (
    <dl>
      <dt>座標</dt>
      <dd>{formatCoord(result.meeting.lon, result.meeting.lat)}</dd>
      {result.friends.map((f) => (
        <Fragment key={f.friend_id}>
          <dt>{f.name} · 已確定路口</dt>
          <dd>{f.visited_nodes.toLocaleString()}</dd>
          <dt>{f.name} · 已檢查道路</dt>
          <dd>{f.explored_edges.toLocaleString()}</dd>
          <dt>{f.name} · 計算耗時</dt>
          <dd>{formatMs(f.execution_time_ms)}</dd>
          <dt>{f.name} · 離道路</dt>
          <dd>{formatMeters(f.snap_distance_m)}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
