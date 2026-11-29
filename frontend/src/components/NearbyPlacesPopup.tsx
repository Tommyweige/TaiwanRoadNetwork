import { useEffect, useId, useRef, useState } from "react";
import type { NearbyPlace } from "../types/api";
import { formatMeters } from "./format";
import { googleMapsPlaceUrl, placesNearestFirst } from "./nearbyPlaces";

const MAP_LINK = "在 Google 地圖開啟";

/** Popup of 附近地點 after 找集合點. Places are nearest to farthest; a click includes that place's Google Maps link. */
export default function NearbyPlacesPopup({
  places,
  onClose,
}: {
  places: NearbyPlace[];
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const sorted = placesNearestFirst(places);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="places-popup" onClick={onClose}>
      <div
        ref={dialogRef}
        className="places-popup__card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id={titleId}>附近地點</h2>
        <p className="hint">由近到遠。點一個附近地點，可在 Google 地圖開啟。</p>
        {sorted.length === 0 ? (
          <p className="muted">附近 500 公尺內沒有找到地點</p>
        ) : (
          <ul className="search-results" aria-label="附近地點">
            {sorted.map((place) => {
              const id = String(place.place_id);
              const chosen = chosenId === id;
              return (
                <li key={id}>
                  <button type="button" aria-pressed={chosen} onClick={() => setChosenId(id)}>
                    <span className="search-results__label">{place.name}</span>
                    <span className="search-results__hint">
                      {place.category} · {formatMeters(place.distance_m)}
                    </span>
                  </button>
                  {chosen && (
                    <a
                      className="places-popup__map"
                      href={googleMapsPlaceUrl(place)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {MAP_LINK}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <button type="button" onClick={onClose}>
          關閉
        </button>
      </div>
    </div>
  );
}
