import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Crosshair, LocateFixed, MapPin, Pencil, Search, Trash2, X } from "lucide-react";
import { getApi } from "../api/client";
import { runErrorMessage } from "../api/errors";
import { onTaiwanIsland } from "../map/island";
import { schemeRouteColor, useColorScheme } from "../theme";
import type { GeocodeResult, PlaceSuggestion, ViewBox } from "../types/api";
import type { Friend } from "./friends";
import { useDialogFocus } from "./useDialogFocus";

export interface FriendMenuRequest {
  friendId: string;
  x: number;
  y: number;
}

interface Props {
  request: FriendMenuRequest | null;
  friend: Friend | null;
  isPhone: boolean;
  shared: boolean;
  isMine: boolean;
  gpsOnly: boolean;
  getViewbox: () => ViewBox | null;
  onClose: () => void;
  onMoveToPlace: (id: string, lng: number, lat: number, name: string) => void;
  onLocateToMe: (id: string) => void;
  onFocusOnMap: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
}

type MenuView = "actions" | "search" | "rename";

const TAIWAN_CENTER: [number, number] = [121.517, 25.047];

function clampPosition(x: number, y: number, w = 264, h = 280): { left: number; top: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  return {
    left: Math.max(12, Math.min(vw - w - 12, x)),
    top: Math.max(12, Math.min(vh - h - 12, y)),
  };
}

/**
 * Context menu (desktop right-click) / bottom action sheet (mobile long-press)
 * for any friend row or map marker pin. Supports searching a new location,
 * moving to current GPS, focusing the pin, renaming, and deleting.
 */
export default function FriendActionMenu({
  request,
  friend,
  isPhone,
  shared,
  isMine,
  gpsOnly,
  getViewbox,
  onClose,
  onMoveToPlace,
  onLocateToMe,
  onFocusOnMap,
  onRename,
  onRemove,
}: Props) {
  const scheme = useColorScheme();
  const dialogRef = useRef<HTMLDivElement>(null);
  const open = request !== null && friend !== null;
  useDialogFocus(open, dialogRef);

  const [view, setView] = useState<MenuView>("actions");
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [geoResults, setGeoResults] = useState<GeocodeResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !friend) return;
    setView("actions");
    setQuery("");
    setSuggestions([]);
    setGeoResults([]);
    setSearchError(null);
    setBusy(false);
    setDraftName(friend.name);
  }, [open, friend?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (view !== "actions") setView("actions");
        else onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, view, onClose]);

  useEffect(() => {
    if (view === "search") searchInputRef.current?.focus();
    else if (view === "rename") renameInputRef.current?.focus();
  }, [view]);

  useEffect(() => {
    if (!open || view !== "search") return;
    const trimmed = query.trim();
    if (!trimmed) {
      setSuggestions([]);
      setGeoResults([]);
      setSearchError(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      const box = getViewbox();
      const center: [number, number] = friend
        ? [friend.lng, friend.lat]
        : box
          ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
          : TAIWAN_CENTER;
      getApi()
        .then((api) => api.suggest(trimmed, center, box))
        .then((items) => {
          if (!alive) return;
          setGeoResults([]);
          setSuggestions(items.filter((s) => onTaiwanIsland(s.lng, s.lat)).slice(0, 6));
          setSearchError(null);
        })
        .catch(() => {
          if (!alive) return;
          setSuggestions([]);
        });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open, view, query, friend, getViewbox]);

  if (!open || !request || !friend) return null;

  const canEdit = !shared || isMine;
  const canSearchLocation = canEdit && !gpsOnly;
  const canRemove = !shared;
  const canFocusOnMap = friend.placed !== false;
  const displayName = friend.name.trim() || "朋友";
  const [r, g, b] = schemeRouteColor(friend.color, scheme);
  const posStyle = isPhone ? undefined : clampPosition(request.x, request.y);

  const handleGeocodeSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setBusy(true);
    setSearchError(null);
    getApi()
      .then((api) => api.geocode(trimmed, getViewbox()))
      .then((items) => {
        const hits = items.filter((item) => onTaiwanIsland(item.lng, item.lat));
        setSuggestions([]);
        setGeoResults(hits.slice(0, 6));
        if (hits.length === 0) setSearchError(`找不到「${trimmed}」，試試地標或路名。`);
      })
      .catch((err) => setSearchError(runErrorMessage(err)))
      .finally(() => setBusy(false));
  };

  const handleRenameSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next = draftName.trim();
    if (next) onRename(friend.id, next);
    onClose();
  };

  return (
    <div
      className={isPhone ? "friend-menu-backdrop friend-menu-backdrop--phone" : "friend-menu-backdrop"}
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={isPhone ? "friend-menu friend-menu--sheet" : "friend-menu friend-menu--popover"}
        style={posStyle}
        role="dialog"
        aria-modal="true"
        aria-label={`${displayName} 的操作選單`}
        tabIndex={-1}
      >
        <div className="friend-menu__head">
          {view !== "actions" && (
            <button
              type="button"
              className="friend-menu__icon-btn"
              aria-label="返回"
              onClick={() => setView("actions")}
            >
              <ArrowLeft size={16} aria-hidden />
            </button>
          )}
          <span className="swatch" style={{ background: `rgb(${r}, ${g}, ${b})` }} aria-hidden />
          <span className="friend-menu__title">
            {view === "search" ? `更改「${displayName}」的地點` : view === "rename" ? "修改名字" : displayName}
          </span>
          <button type="button" className="friend-menu__icon-btn" aria-label="關閉選單" onClick={onClose}>
            <X size={16} aria-hidden />
          </button>
        </div>

        {view === "actions" && (
          <div className="friend-menu__list">
            {canSearchLocation && (
              <button type="button" className="friend-menu__item" onClick={() => setView("search")}>
                <MapPin size={16} aria-hidden />
                <span>搜尋／更改地點</span>
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="friend-menu__item"
                onClick={() => {
                  onClose();
                  onLocateToMe(friend.id);
                }}
              >
                <LocateFixed size={16} aria-hidden />
                <span>移到我的目前位置</span>
              </button>
            )}
            {canFocusOnMap && (
              <button
                type="button"
                className="friend-menu__item"
                onClick={() => {
                  onClose();
                  onFocusOnMap(friend.id);
                }}
              >
                <Crosshair size={16} aria-hidden />
                <span>在地圖上定位</span>
              </button>
            )}
            {canEdit && (
              <button type="button" className="friend-menu__item" onClick={() => setView("rename")}>
                <Pencil size={16} aria-hidden />
                <span>改名字</span>
              </button>
            )}
            {canRemove && (
              <button
                type="button"
                className="friend-menu__item friend-menu__item--danger"
                onClick={() => {
                  onClose();
                  onRemove(friend.id);
                }}
              >
                <Trash2 size={16} aria-hidden />
                <span>刪除</span>
              </button>
            )}
            {shared && !isMine && !canFocusOnMap && (
              <p className="hint friend-menu__note">此成員尚未放置位置。</p>
            )}
            {shared && isMine && gpsOnly && (
              <p className="hint friend-menu__note">房主已啟用「僅限 GPS」，無法手動輸入地點。</p>
            )}
          </div>
        )}

        {view === "search" && (
          <div className="friend-menu__search">
            <form className="friend-menu__search-row" onSubmit={handleGeocodeSubmit}>
              <Search size={15} className="friend-menu__search-glyph" aria-hidden />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                placeholder="輸入地標、捷運站或地址"
                aria-label="搜尋新地點"
                enterKeyHint="search"
                onChange={(event) => setQuery(event.target.value)}
              />
              <button type="submit" disabled={busy || !query.trim()}>
                {busy ? "…" : "搜尋"}
              </button>
            </form>
            {searchError && (
              <p className="warn friend-menu__note" role="alert">
                {searchError}
              </p>
            )}
            {(suggestions.length > 0 || geoResults.length > 0) && (
              <ul className="friend-menu__results" aria-label="地點搜尋結果">
                {suggestions.map((item, idx) => (
                  <li key={`s-${idx}-${item.lat}-${item.lng}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onMoveToPlace(friend.id, item.lng, item.lat, item.name);
                      }}
                    >
                      <strong>{item.name}</strong>
                      <span>
                        {[item.category, item.district].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  </li>
                ))}
                {geoResults.map((item, idx) => (
                  <li key={`g-${idx}-${item.lat}-${item.lng}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onMoveToPlace(friend.id, item.lng, item.lat, item.name);
                      }}
                    >
                      <strong>{item.name}</strong>
                      {item.address && <span>{item.address}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {view === "rename" && (
          <form className="friend-menu__rename" onSubmit={handleRenameSubmit}>
            <input
              ref={renameInputRef}
              value={draftName}
              maxLength={20}
              aria-label="朋友名字"
              placeholder="輸入新名字"
              enterKeyHint="done"
              onChange={(event) => setDraftName(event.target.value)}
            />
            <button type="submit" className="primary" disabled={!draftName.trim()}>
              確認改名
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
