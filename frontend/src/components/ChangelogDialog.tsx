import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { APP_VERSION, CHANGELOG } from "../changelog";
import { useDialogFocus } from "./useDialogFocus";

/** Flat, restrained release-notes modal triggered from the map info popover or update strip. */
export default function ChangelogDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="changelog-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="changelog-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="changelog-title"
        tabIndex={-1}
      >
        <div className="changelog-dialog__header">
          <div>
            <h2 id="changelog-title">更新紀錄</h2>
            <p className="changelog-dialog__version">目前版本 v{APP_VERSION}</p>
          </div>
          <button type="button" className="changelog-dialog__close" aria-label="關閉更新紀錄" onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="changelog-dialog__body">
          {CHANGELOG.map((entry) => (
            <section key={entry.version} className="changelog-entry">
              <div className="changelog-entry__head">
                <span className="changelog-entry__ver">v{entry.version}</span>
                <time dateTime={entry.date}>{entry.date}</time>
              </div>
              <h3>{entry.headline}</h3>
              <ul>
                {entry.items.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
