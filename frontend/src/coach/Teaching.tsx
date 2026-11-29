import {
  Children,
  Fragment,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { CoachDemo } from "./demos";
import { LESSONS, type LessonId } from "./lessons";
import { placeNote, type Box } from "./placeNote";
import "./coach.css";

interface TeachingApi {
  open: boolean;
  lessonId: LessonId | null;
  anchorEl: HTMLElement | null;
  toggle: () => void;
  ask: (id: LessonId, target: EventTarget | null) => void;
  dismissNote: () => void;
}

const CLOSED: TeachingApi = {
  open: false,
  lessonId: null,
  anchorEl: null,
  toggle: () => {},
  ask: () => {},
  dismissNote: () => {},
};

const TeachingContext = createContext<TeachingApi>(CLOSED);

function anchorElement(target: EventTarget | null): HTMLElement | null {
  const element = target instanceof Element ? target : null;
  const node =
    element?.closest("button, input, [role='tab'], [role='radio'], canvas") ??
    element?.closest("[data-coach]") ??
    element;
  return node instanceof HTMLElement ? node : null;
}

/** The innermost coach element owns the event, so a zoom button inside the map is not stolen by the map. */
function owns(target: EventTarget | null, current: EventTarget | null): boolean {
  if (!(current instanceof Element)) return false;
  const element = target instanceof Element ? target : null;
  return element?.closest("[data-coach]") === current;
}

function isTeachingKey(event: KeyboardEvent): boolean {
  if (event.key !== "Enter" && event.key !== " ") return false;
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
    return event.key === "Enter";
  }
  return event.target instanceof HTMLButtonElement;
}

/**
 * Opt-in coach. Closed by default: nothing is intercepted and nothing is stored.
 * While open, a press on a wrapped control shows a note beside it and does not run the control.
 * The map still pans; only a click (not a drag) asks about placing a friend.
 */
export function TeachingProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [lessonId, setLessonId] = useState<LessonId | null>(null);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const lessonRef = useRef(lessonId);
  lessonRef.current = lessonId;

  const dismissNote = useCallback(() => {
    setLessonId(null);
    setAnchorEl(null);
  }, []);

  const toggle = useCallback(() => {
    setOpen((value) => !value);
    setLessonId(null);
    setAnchorEl(null);
  }, []);

  const ask = useCallback((id: LessonId, target: EventTarget | null) => {
    setLessonId(id);
    setAnchorEl(anchorElement(target));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (lessonRef.current) {
        setLessonId(null);
        setAnchorEl(null);
        return;
      }
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const value: TeachingApi = { open, lessonId, anchorEl, toggle, ask, dismissNote };
  return <TeachingContext.Provider value={value}>{children}</TeachingContext.Provider>;
}

export function useTeaching(): TeachingApi {
  return useContext(TeachingContext);
}

/** Keeps a control disabled during normal use, and clickable while the coach is open. */
export function useTeachableDisabled(disabled: boolean): boolean {
  const { open } = useTeaching();
  return disabled && !open;
}

export function CoachTarget({ id, children }: { id: LessonId; children: ReactNode }) {
  const teaching = useTeaching();
  if (!teaching.open) return <>{children}</>;

  const take = (event: SyntheticEvent, kind: "pointer" | "click" | "key") => {
    if (!owns(event.target, event.currentTarget)) return;
    if (id === "map" && kind === "pointer") return;
    if (kind === "key" && !isTeachingKey(event as KeyboardEvent)) return;
    event.preventDefault();
    event.stopPropagation();
    teaching.ask(id, event.target);
  };

  const props = {
    "data-coach": id,
    "data-teaching": "on" as const,
    onPointerDownCapture: (event: PointerEvent) => take(event, "pointer"),
    onClickCapture: (event: MouseEvent) => take(event, "click"),
    onKeyDownCapture: (event: KeyboardEvent) => take(event, "key"),
  };

  return <>{decorate(children, props)}</>;
}

/** Puts the coach on a real DOM node. Host components keep their own root, so layout does not gain a box. */
function decorate(children: ReactNode, props: Record<string, unknown>): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement(child)) return child;
    if (child.type === Fragment) return decorate((child.props as { children?: ReactNode }).children, props);
    if (typeof child.type === "string") return cloneElement(child as ReactElement<Record<string, unknown>>, props);
    return (
      <div className="coach-target" {...props}>
        {child}
      </div>
    );
  });
}

/** Quiet entry. One button opens the coach and, while it is open, dismisses it. */
export function TeachingEntry() {
  const { open, toggle } = useTeaching();
  return (
    <div className="coach-entry">
      <button
        type="button"
        className="coach-entry__button"
        aria-pressed={open}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
      >
        {open ? "關閉用法" : "用法"}
      </button>
      {open && (
        <p className="coach-entry__hint" role="status">
          點一個控制，看它怎麼用
        </p>
      )}
    </div>
  );
}

const NOTE_FALLBACK = { width: 260, height: 280 };

/** The note for the control the user just asked about. No backdrop. */
export function TeachingNote() {
  const { lessonId, anchorEl, dismissNote } = useTeaching();
  const noteRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<Box | null>(null);
  const [measured, setMeasured] = useState(NOTE_FALLBACK);
  const lesson = lessonId ? LESSONS[lessonId] : null;

  useLayoutEffect(() => {
    if (!anchorEl) {
      setAnchor(null);
      return;
    }
    const update = () => {
      const rect = anchorEl.getBoundingClientRect();
      setAnchor({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchorEl]);

  useLayoutEffect(() => {
    const el = noteRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setMeasured((prev) =>
      Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
        ? prev
        : { width: rect.width, height: rect.height },
    );
  }, [lessonId, anchor]);

  useEffect(() => {
    if (!lesson) return;
    const button = noteRef.current?.querySelector("button");
    button?.focus();
  }, [lesson]);

  if (!lesson || !anchor) return null;
  const pos = placeNote(anchor, measured, { width: window.innerWidth, height: window.innerHeight });

  return createPortal(
    <div ref={noteRef} className="coach-note" role="note" aria-label={lesson.title} style={{ top: pos.top, left: pos.left }}>
      <p className="coach-note__title">{lesson.title}</p>
      <p className="coach-note__body">{lesson.body}</p>
      <CoachDemo kind={lesson.demo} title={lesson.title} />
      <button type="button" className="coach-note__ok" onClick={dismissNote}>
        知道了
      </button>
    </div>,
    document.body,
  );
}
