import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { getApi } from "../api/client";
import { ApiError, runErrorMessage } from "../api/errors";
import type { GeocodeResult, ViewBox } from "../types/api";
import {
  defaultTarget,
  enterAction,
  MAX_QUERY_LENGTH,
  nextPointHint,
  normalizeQuery,
  resultLabel,
  targetChoices,
  targetLabel,
  targetPlaceholder,
  type PointState,
  type SearchMode,
  type SearchTarget,
} from "./search";

interface Props {
  mode: SearchMode;
  points: PointState;
  /** Places (lng, lat) as `target`. `name` is the picked place's name. */
  onPick: (lng: number, lat: number, name: string, target: SearchTarget) => void;
  /** Bounds of the visible map, read when a search runs. */
  getViewbox?: () => ViewBox | null;
}

type SearchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "results"; results: GeocodeResult[] }
  | { kind: "empty"; q: string }
  | { kind: "error"; message: string };

const IDLE: SearchState = { kind: "idle" };

export default function PlaceSearch({ mode, points, onPick, getViewbox }: Props) {
  const [text, setText] = useState("");
  const [state, setState] = useState<SearchState>(IDLE);
  /** User's choice when it differs from the mode default. Cleared after a pick and when the mode changes. */
  const [override, setOverride] = useState<SearchTarget | null>(null);
  /** Bumped per search (and when the list is closed) so a late response is ignored. */
  const requestId = useRef(0);
  /** Normalized query that produced the current results, if a response has arrived. */
  const lastQuery = useRef<string | null>(null);

  useEffect(() => {
    setOverride(null);
  }, [mode]);

  const choices = targetChoices(mode);
  const target = override ?? defaultTarget(mode, points);
  const label = targetLabel(target);

  const close = () => {
    requestId.current++;
    setState(IDLE);
  };

  const pick = (r: GeocodeResult) => {
    close();
    setText("");
    lastQuery.current = null;
    setOverride(null);
    onPick(r.lng, r.lat, r.name, target);
  };

  const switchTarget = () => {
    const next = choices.find((choice) => choice !== target);
    if (next) setOverride(next);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (enterAction(state.kind === "results", text, lastQuery.current) === "pickFirst" && state.kind === "results") {
      const first = state.results[0];
      if (first) pick(first);
      return;
    }
    const q = normalizeQuery(text);
    if (q === null) {
      close();
      return;
    }
    const id = ++requestId.current;
    setState({ kind: "loading" });
    try {
      const api = await getApi();
      const results = await api.geocode(q, getViewbox?.() ?? null);
      if (id !== requestId.current) return;
      lastQuery.current = q;
      const only = results[0];
      if (results.length === 1 && only) {
        pick(only);
        return;
      }
      setState(results.length ? { kind: "results", results } : { kind: "empty", q });
    } catch (err) {
      if (id !== requestId.current) return;
      if (!(err instanceof ApiError)) console.error(err);
      setState({ kind: "error", message: runErrorMessage(err) });
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && state.kind !== "idle") {
      e.preventDefault();
      close();
    }
  };

  const loading = state.kind === "loading";
  const hint = nextPointHint(target, points);

  return (
    <div className="place-search" onKeyDown={onKeyDown}>
      <form role="search" className="search-row" onSubmit={onSubmit}>
        {choices.length > 1 ? (
          <button type="button" className="search-target" aria-label={`放到：${label}（點一下切換）`} onClick={switchTarget}>
            {label}
          </button>
        ) : (
          <span className="search-target">{label}</span>
        )}
        <input
          type="search"
          aria-label="搜尋地點或地址"
          placeholder={targetPlaceholder(target)}
          enterKeyHint="search"
          maxLength={MAX_QUERY_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" disabled={loading}>
          {loading ? "搜尋中…" : "搜尋"}
        </button>
      </form>
      {state.kind === "results" && (
        <ul className="search-results" aria-label="搜尋結果">
          {state.results.map((r, i) => (
            <li key={`${i}-${r.lat}-${r.lng}`}>
              <button type="button" onClick={() => pick(r)}>
                <span className="search-results__label">{resultLabel(r)}</span>
                <span className="search-results__hint">{hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.kind === "empty" && (
        <p className="hint">找不到「{state.q}」。可以試試地標名稱或「市＋區＋路名」，門牌號碼常常查不到。</p>
      )}
      {state.kind === "error" && (
        <p className="warn" role="alert">
          {state.message}
        </p>
      )}
    </div>
  );
}
