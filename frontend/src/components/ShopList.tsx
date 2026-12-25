import { useEffect, useState } from "react";
import type { FairShop, Objective } from "../types/api";
import { formatKm, formatLocation } from "./format";
import { driveTimeText } from "./resultView";
import { SHOP_LIST_TITLE, sortShopsForObjective, topShopBadge } from "./shopRanking";
import { selectedShop, shopShareText } from "./shops";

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

/** Ranked real shops. Tapping one draws routes; nothing here is placed on the map. */
export default function ShopList({
  shops,
  selectedId,
  objective,
  onSelect,
}: {
  shops: FairShop[];
  selectedId: string | null;
  objective: Objective;
  onSelect: (placeId: string) => void;
}) {
  const ordered = sortShopsForObjective(shops, objective);
  const selected = selectedShop(ordered, selectedId);
  const [copyStatus, setCopyStatus] = useState<{ mode: "copy" | "share"; ok: boolean } | null>(null);
  const [pressingId, setPressingId] = useState<string | null>(null);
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
  const text = shopShareText(selected);

  const copy = (mode: "copy" | "share" = "copy") => {
    void copyText(text).then((ok) => setCopyStatus({ mode, ok }));
  };
  const share = () => {
    const nav = navigator as Navigator & { share?: (data: { text: string }) => Promise<void> };
    if (typeof nav.share === "function") {
      void nav.share({ text }).catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        copy("share");
      });
      return;
    }
    copy("share");
  };

  return (
    <section className="shop-list" aria-label={title}>
      <h3>{title}</h3>
      <ul aria-label={title}>
        {ordered.map((shop, index) => {
          const on = shop.place_id === selected.place_id;
          const pressing = pressingId === shop.place_id;
          const where = formatLocation(shop.county, shop.district);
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
                  {index === 0 && <span className="tag">{topShopBadge(objective)}</span>}
                </span>
                <span className="shop-list__meta">
                  {shop.category} · {where}
                </span>
                <span className="shop-list__legs">
                  {shop.friends.map((leg, i) => (
                    <span key={leg.friend_id} className="shop-list__leg">
                      {leg.name} {formatKm(leg.distance_m)}（{driveTimeText(leg.distance_m)}）
                      {i < shop.friends.length - 1 ? "、" : ""}
                    </span>
                  ))}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="shop-list__share">
        <button type="button" onClick={() => copy("copy")}>
          {copyStatus?.mode === "copy" && copyStatus.ok ? "已複製" : "複製文字"}
        </button>
        <button type="button" onClick={share}>
          {copyStatus?.mode === "share" && copyStatus.ok ? "已複製" : "分享"}
        </button>
        {copyStatus !== null && (
          <span role="status">
            {copyStatus.ok ? "已複製，可以貼到 LINE" : "複製失敗，請手動選取文字分享"}
          </span>
        )}
      </div>
      <p className="hint small">店家資料來自 OpenStreetMap，出發前可點「Google 地圖導航」確認營業與內用資訊。</p>
    </section>
  );
}