import { useId, useState } from "react";
import type { NearbyPlace } from "../types/api";
import { formatMeters } from "./format";
import { googleMapsPlaceUrl, placesNearestFirst } from "./nearbyPlaces";

/** Clickable hint after 找集合點. The nearby places stay hidden until the hint is clicked. */
export default function NearbyPlacesHint({ places }: { places: NearbyPlace[] }) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const sorted = placesNearestFirst(places);

  return (
    <div className="places-hint">
      <button
        type="button"
        className="places-hint__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        查看附近地點
      </button>
      {open &&
        (sorted.length === 0 ? (
          <div id={panelId} role="region" aria-label="附近地點">
            <p className="muted">附近 500 公尺內沒有找到地點</p>
          </div>
        ) : (
          <ul id={panelId} className="search-results" aria-label="附近地點">
            {sorted.map((place) => (
              <li key={String(place.place_id)}>
                <a href={googleMapsPlaceUrl(place)} target="_blank" rel="noopener noreferrer">
                  <span className="search-results__label">{place.name}</span>
                  <span className="search-results__hint">
                    {place.category} · {formatMeters(place.distance_m)}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
