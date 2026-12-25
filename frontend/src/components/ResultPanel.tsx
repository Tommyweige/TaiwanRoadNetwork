import { Fragment, useEffect, useState } from "react";
import { Check, Navigation, Share } from "lucide-react";
import { selectedPointLabel } from "../map/pointLabel";
import { schemeRouteColor, useColorScheme } from "../theme";
import type { SolveOk } from "../types/api";
import { formatCoord, formatKm, formatLocation, formatMeters, formatMs } from "./format";
import { allDriveTimesSummary, cleanNotes, driveTimeText, rankFriends, travelImbalanceHint } from "./resultView";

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
}: {
  result: SolveOk;
  title?: string;
  objective?: "min_sum" | "minimax";
  compareText?: string | null;
}) {
  const scheme = useColorScheme();
  const [shareStatus, setShareStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (shareStatus === "idle") return;
    const timer = window.setTimeout(() => setShareStatus("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [shareStatus]);

  const m = result.meeting;
  const ranked = rankFriends(result);
  const minDistance = ranked[0]?.distance_m;
  const imbalance =
    title === "集合點" && objective !== undefined ? travelImbalanceHint(result, objective) : null;
  const headingTitle = `${title}：${m.name ? m.name : formatLocation(m.county, m.district)}`;
  const locationText = formatLocation(m.county, m.district);
  const href = selectedPointLabel(m).href;
  const who = allDriveTimesSummary(result);
  const notes = cleanNotes(result.notes);
  const hasNotes = Boolean(compareText || imbalance || result.tie_note || notes.length > 0);

  return (
    <section className="result">
      <div className="result-hero">
        <h2 className="result-hero__title">{headingTitle}</h2>
        {m.name && <p className="muted result-hero__location">{locationText}</p>}
        <div className="result-hero__kpis">
          <div className="result-kpi">
            <span className="result-kpi__label">最遠車程</span>
            <strong className="result-kpi__value">{driveTimeText(result.max_distance_m)}</strong>
          </div>
          <div className="result-kpi">
            <span className="result-kpi__label">總距離</span>
            <strong className="result-kpi__value">{formatKm(result.total_distance_m)}</strong>
          </div>
        </div>
        <div className="result-hero__actions">
          <a className="result-hero__nav" href={href} target="_blank" rel="noopener noreferrer">
            <Navigation size={16} aria-hidden />
            Google 地圖導航
          </a>
          <button
            type="button"
            className="result-hero__share"
            aria-label="分享"
            title="分享"
            onClick={() => {
              void sharePlace(headingTitle, who ? `${headingTitle}（${who}）` : headingTitle, href).then(
                (outcome) => {
                  if (outcome === "copied") setShareStatus("copied");
                  else if (outcome === "failed") setShareStatus("failed");
                },
              );
            }}
          >
            {shareStatus === "copied" ? <Check size={18} aria-hidden /> : <Share size={18} aria-hidden />}
          </button>
          {shareStatus !== "idle" && (
            <span className="result-hero__copied" role="status">
              {shareStatus === "copied" ? "已複製連結" : "複製失敗"}
            </span>
          )}
        </div>
        {hasNotes && (
          <div className="result-hero__notes">
            {compareText && <p className="muted compare">{compareText}</p>}
            {imbalance && <p className="warn">{imbalance}</p>}
            {result.tie_note && <p className="note">{result.tie_note}</p>}
            {notes.map((n, i) => (
              <p key={i} className="note">
                {n}
              </p>
            ))}
          </div>
        )}
      </div>
      {ranked.length > 0 && (
        <>
          <ol className="ranked result-legs">
            {ranked.map((f) => {
              const [r, g, b] = schemeRouteColor(f.color, scheme);
              const isNearest = ranked.length >= 2 && minDistance !== undefined && f.distance_m === minDistance;
              return (
                <li key={f.friend_id}>
                  <span className="swatch" style={{ background: `rgb(${r}, ${g}, ${b})` }} aria-hidden />
                  <div className="ranked__who">
                    <span className="ranked__name">
                      <strong>{f.name}</strong>
                      {objective === "minimax" && f.farthest && <span className="tag">最遠</span>}
                      {objective === "min_sum" && isNearest && <span className="tag">最近</span>}
                    </span>
                    {f.snapNote && <span className="ranked__note muted">{f.snapNote}</span>}
                  </div>
                  <div className="ranked__metric">
                    <span className="ranked__drive">開車{f.driveText}</span>
                    <span className="ranked__dist muted">{f.distanceText}</span>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="hint result-legs__caption">開車時間以平均時速 40 公里粗估，不是導航時間</p>
        </>
      )}
    </section>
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
