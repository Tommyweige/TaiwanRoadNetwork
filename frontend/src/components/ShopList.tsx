import { useEffect, useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import { schemeRouteColor, useColorScheme } from "../theme";
import type { FairShop, Objective } from "../types/api";
import { formatKm, formatLocation } from "./format";
import { hasFiniteDuration, travelTimeText } from "./resultView";
import { SHOP_LIST_TITLE, sortShopsForObjective, topShopBadge } from "./shopRanking";
import { selectedShop, shopShareText } from "./shops";
import { useGooglePlaceId } from "./useGooglePlaceId";

export const SHOP_PAGE_SIZE = 10;
const COMPACT_LEG_THRESHOLD = 5;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** Ranked real shops with optional category tabs and progressive "+10" reveal. */
export default function ShopList({
  shops,
  selectedId,
  objective,
  friendColors,
  onSelect,
}: {
  shops: FairShop[];
  selectedId: string | null;
  objective: Objective;
  friendColors?: Record<string, string>;
  onSelect: (placeId: string) => void;
}) {
  const scheme = useColorScheme();
  const ordered = useMemo(() => sortShopsForObjective(shops, objective), [shops, objective]);
  const selected = selectedShop(ordered, selectedId);
  const googlePlaceId = useGooglePlaceId(selected);
  const [copyStatus, setCopyStatus] = useState<{ mode: "copy" | "share"; ok: boolean } | null>(null);
  const [pressingId, setPressingId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>("__all__");
  const [visibleCount, setVisibleCount] = useState(SHOP_PAGE_SIZE);

  // Reset pagination & filter when a brand-new shop list arrives.
  const listKey = useMemo(() => ordered.map((s) => s.place_id).join(","), [ordered]);
  useEffect(() => {
    setActiveCategory("__all__");
    setVisibleCount(SHOP_PAGE_SIZE);
  }, [listKey]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const shop of ordered) {
      counts.set(shop.category, (counts.get(shop.category) ?? 0) + 1);
    }
    return [...counts.entries()];
  }, [ordered]);

  const filtered = useMemo(
    () =>
      activeCategory === "__all__"
        ? ordered
        : ordered.filter((shop) => shop.category === activeCategory),
    [ordered, activeCategory],
  );

  // Always show the selected shop even if it lives on a later page or outside the filter tab.
  const shown = useMemo(() => {
    const page = filtered.slice(0, visibleCount);
    if (selected && !page.some((s) => s.place_id === selected.place_id)) {
      const inFiltered = filtered.find((s) => s.place_id === selected.place_id);
      if (inFiltered) return [...page, inFiltered];
    }
    return page;
  }, [filtered, visibleCount, selected]);

  useEffect(() => {
    if (selectedId !== null) setPressingId(null);
  }, [selectedId]);
  useEffect(() => {
    if (copyStatus === null) return;
    const timer = window.setTimeout(() => setCopyStatus(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  if (ordered.length === 0 || selected === null) return null;
  const title = SHOP_LIST_TITLE[objective];
  const text = shopShareText(selected, googlePlaceId);
  const remaining = Math.max(0, filtered.length - shown.length);
  const showCollapse = visibleCount > SHOP_PAGE_SIZE && remaining === 0 && filtered.length > SHOP_PAGE_SIZE;

  const copy = (mode: "copy" | "share" = "copy") => {
    void copyText(text).then((ok) => setCopyStatus({ mode, ok }));
  };

  return (
    <section className="shop-list" aria-label={title}>
      <h3>
        {title}（{ordered.length}）
      </h3>
      {categoryCounts.length >= 2 && (
        <div className="shop-list__tabs" role="tablist" aria-label="依類別篩選店家">
          <button
            type="button"
            role="tab"
            aria-selected={activeCategory === "__all__"}
            className={activeCategory === "__all__" ? "is-active" : undefined}
            onClick={() => {
              setActiveCategory("__all__");
              setVisibleCount(SHOP_PAGE_SIZE);
            }}
          >
            全部（{ordered.length}）
          </button>
          {categoryCounts.map(([cat, count]) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={activeCategory === cat}
              className={activeCategory === cat ? "is-active" : undefined}
              onClick={() => {
                setActiveCategory(cat);
                setVisibleCount(SHOP_PAGE_SIZE);
              }}
            >
              {cat}（{count}）
            </button>
          ))}
        </div>
      )}
      <ul aria-label={title}>
        {shown.map((shop) => {
          const on = shop.place_id === selected.place_id;
          const pressing = pressingId === shop.place_id;
          const where = formatLocation(shop.county, shop.district);
          const legsHaveDur =
            shop.friends.length > 0 && shop.friends.every((leg) => hasFiniteDuration(leg.duration_s));
          const sortedLegs = [...shop.friends].sort((a, b) => {
            if (legsHaveDur) {
              const diff = (a.duration_s as number) - (b.duration_s as number);
              if (diff !== 0) return diff;
            }
            return a.distance_m - b.distance_m;
          });
          const compactLegs = !on && !pressing && sortedLegs.length > COMPACT_LEG_THRESHOLD;
          const isTop = shop.place_id === ordered[0]?.place_id;
          const avgDist =
            sortedLegs.length > 0
              ? sortedLegs.reduce((sum, leg) => sum + leg.distance_m, 0) / sortedLegs.length
              : 0;
          const avgDurS =
            hasFiniteDuration(shop.total_duration_s) && shop.friends.length > 0
              ? shop.total_duration_s / shop.friends.length
              : null;
          return (
            <li key={shop.place_id}>
              <button
                type="button"
                aria-pressed={on || pressing}
                className={pressing && !on ? "is-pressing" : undefined}
                onClick={() => {
                  setPressingId(shop.place_id);
                  onSelect(shop.place_id);
                }}
              >
                <span className="shop-list__name">
                  <span className="shop-list__title">{shop.name}</span>
                  {isTop && <span className="tag tag--accent">{topShopBadge(objective)}</span>}
                  {(on || pressing) && (
                    <span className="shop-list__check" aria-hidden>
                      <Check size={14} strokeWidth={2.75} />
                    </span>
                  )}
                </span>
                <span className="shop-list__meta">
                  {shop.category}，{where}
                </span>
                {compactLegs ? (
                  <span className="shop-list__summary">
                    最遠{" "}
                    {travelTimeText(shop.max_duration_s, shop.max_distance_m).replace(/^約\s*/, "")}{" "}
                    · 平均{" "}
                    {travelTimeText(avgDurS, avgDist).replace(/^約\s*/, "")}{" "}
                    · 總距 {formatKm(shop.total_distance_m)}
                  </span>
                ) : (
                  <span className="shop-list__legs">
                    {sortedLegs.map((leg) => {
                      const hex = friendColors?.[leg.friend_id];
                      const dotColor = hex
                        ? `rgb(${schemeRouteColor(hex, scheme).join(", ")})`
                        : undefined;
                      const compactTime = travelTimeText(leg.duration_s, leg.distance_m).replace(
                        /^約\s*/,
                        "",
                      );
                      return (
                        <span key={leg.friend_id} className="shop-list__leg">
                          {dotColor && (
                            <span className="shop-list__dot" style={{ background: dotColor }} aria-hidden />
                          )}
                          <span>{leg.name}</span>
                          <span className="shop-list__leg-time">{compactTime}</span>
                        </span>
                      );
                    })}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {(remaining > 0 || showCollapse) && (
        <div className="shop-list__more">
          {remaining > 0 && (
            <button
              type="button"
              className="shop-list__more-btn"
              onClick={() => setVisibleCount((prev) => prev + SHOP_PAGE_SIZE)}
            >
              顯示更多店家（還有 {remaining} 間）
            </button>
          )}
          {showCollapse && (
            <button
              type="button"
              className="link shop-list__collapse-btn"
              onClick={() => setVisibleCount(SHOP_PAGE_SIZE)}
            >
              收合回前 {SHOP_PAGE_SIZE} 間
            </button>
          )}
        </div>
      )}
      <div className="shop-list__share">
        <button type="button" onClick={() => copy("copy")}>
          <Copy size={14} aria-hidden />
          {copyStatus?.mode === "copy" && copyStatus.ok ? "已複製" : "複製店家清單"}
        </button>
        {copyStatus !== null && (
          <span role="status" className="shop-list__share-status">
            {copyStatus.ok ? "已複製，可以貼到 LINE" : "複製失敗，請手動選取文字分享"}
          </span>
        )}
      </div>
      <p className="hint small">
        店家資料優先查詢 Google 地圖（額度滿時改用 OpenStreetMap 備援），出發前可點上方「Google 地圖導航」確認營業與內用資訊。
      </p>
    </section>
  );
}
