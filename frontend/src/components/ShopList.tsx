import { useEffect, useState } from "react";
import type { FairShop, Objective } from "../types/api";
import { formatKm, formatLocation } from "./format";
import { SHOP_LIST_TITLE, sortShopsForObjective, topShopBadge } from "./shopList";
import { selectedShop, shopShareText } from "./shops";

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
  const [copied, setCopied] = useState(false);
  const [pressingId, setPressingId] = useState<string | null>(null);
  useEffect(() => {
    if (selectedId !== null) setPressingId(null);
  }, [selectedId]);
  if (ordered.length === 0 || selected === null) return null;
  const title = SHOP_LIST_TITLE[objective];
  const text = shopShareText(selected);

  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => setCopied(true));
  };
  const share = () => {
    const nav = navigator as Navigator & { share?: (data: { text: string }) => Promise<void> };
    if (typeof nav.share === "function") {
      void nav.share({ text }).catch(() => copy());
      return;
    }
    copy();
  };

  return (
    <section className="shop-list" aria-label={title}>
      <h3>{title}</h3>
      <ul aria-label={title}>
        {ordered.map((shop, index) => {
          const on = shop.place_id === selected.place_id;
          const pressing = pressingId === shop.place_id;
          const where = formatLocation(shop.county, shop.district);
          const legs = shop.friends.map((leg) => `${leg.name} ${formatKm(leg.distance_m)}`).join("、");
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
                  {shop.name}
                  {index === 0 && <span className="tag">{topShopBadge(objective)}</span>}
                </span>
                <span className="shop-list__meta">
                  {shop.category} · {where}
                </span>
                <span className="shop-list__legs">{legs}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="shop-list__share">
        <button type="button" onClick={copy}>
          複製文字
        </button>
        <button type="button" onClick={share}>
          分享
        </button>
        {copied && <span role="status">已複製，可以貼到 LINE</span>}
      </div>
    </section>
  );
}