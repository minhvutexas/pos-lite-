import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { charsPerLine, layoutLines, type PrintDoc } from "../domain/printDoc";
import { useStore } from "../state/store";
import { LANG_NAMES, type Lang } from "../i18n/i18n";
import { lang, setLang, t } from "../i18n/lang";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Outside .app, which is hidden when a receipt or pay slip prints.
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost" onClick={onClose} aria-label={t("Close")}>✕</button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];

/** Touch keypad that edits a string value. */
export function Keypad({ value, onChange, allowDot = true }: { value: string; onChange: (v: string) => void; allowDot?: boolean }) {
  const press = (k: string) => {
    if (k === "⌫") return onChange(value.slice(0, -1));
    if (k === ".") return allowDot && !value.includes(".") && onChange(value + ".");
    if (value.includes(".") && value.split(".")[1].length >= 2) return;
    onChange(value + k);
  };
  return (
    <div className="keypad">
      {KEYS.map((k) => (
        <button key={k} className="btn key" onClick={() => press(k)} disabled={k === "." && !allowDot}>
          {k}
        </button>
      ))}
    </div>
  );
}

export function StaffChip({ staffId }: { staffId: string | null }) {
  const { state } = useStore();
  const s = state.staff.find((x) => x.id === staffId);
  if (!s) return <span className="chip muted">{t("Unassigned")}</span>;
  return <span className="chip" style={{ background: s.color }}>{s.name}</span>;
}

export function elapsed(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  // Revoking right away can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Shows a print document as the receipt printer would lay it out. */
export function PrintPreview({ doc, paperWidthMm }: { doc: PrintDoc; paperWidthMm: 58 | 80 }) {
  const width = charsPerLine(paperWidthMm);
  return (
    <div className="receipt print-preview" style={{ width: `${width}ch` }}>
      {layoutLines(doc, width).map((l, i) => (
        <div key={i} className={`${l.bold ? "b" : ""} ${l.big ? "big" : ""}`}>{l.text || " "}</div>
      ))}
    </div>
  );
}

/** One line under the menu: is this device saving to the server? */
export function SyncBadge() {
  const { status, pendingCount } = useStore();
  const text = {
    local: t("Saved on this device only"),
    connecting: t("Connecting to server…"),
    online: t("Synced with server"),
    offline: !pendingCount ? t("Server offline")
      : pendingCount === 1 ? t("Server offline, 1 change waiting")
      : t("Server offline, {n} changes waiting", { n: pendingCount }),
  }[status];
  return <div className={`sync-badge ${status}`} title={text}><span className="sync-dot" />{text}</div>;
}

/** English / Tiếng Việt for this device. The choice is remembered on this device only. */
export function LangSwitch({ className = "" }: { className?: string }) {
  const current = lang();
  return (
    <div className={`seg lang-switch ${className}`} role="group" aria-label="Language / Ngôn ngữ">
      {(Object.keys(LANG_NAMES) as Lang[]).map((l) => (
        <button key={l} lang={l} className={current === l ? "on" : ""} aria-pressed={current === l} onClick={() => setLang(l)}>
          <span className="long">{LANG_NAMES[l]}</span>
          <span className="short">{l.toUpperCase()}</span>
        </button>
      ))}
    </div>
  );
}
