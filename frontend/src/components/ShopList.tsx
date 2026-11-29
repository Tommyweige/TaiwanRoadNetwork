import { useState } from "react";
import type { FairShop } from "../types/api";
import { formatKm, formatLocation } from "./format";
import { selectedShop, shopShareText } from "./shops";

/** Ranked real shops. Tapping one draws routes; nothing here is placed on the map. */
export default function ShopList({
  shops,
  selectedId,
  onSelect,
}: {
  shops: FairShop[];
  selectedId: string | null;
  onSelect: (placeId: string) => void;
}) {
  const selected = selectedShop(shops, selectedId);
  const [copied, setCopied] = useState(false);
  if (shops.length === 0 || selected === null) return null;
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
    <section className="shop-list" aria-label="公平的店">
      <h3>最公平的店</h3>
      <ul aria-label="公平的店">
        {shops.map((shop) => {
          const on = shop.place_id === selected.place_id;
          const where = formatLocation(shop.county, shop.district);
          const legs = shop.friends.map((leg) => `${leg.name} ${formatKm(leg.distance_m)}`).join("、");
          return (
            <li key={shop.place_id}>
              <button type="button" aria-pressed={on} onClick={() => onSelect(shop.place_id)}>
                <span className="shop-list__name">{shop.name}</span>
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
