"use client";

import { useCallback, useEffect, useId, useState, type ReactNode } from "react";

/** The few pieces every team page is made of. Styles are in app/team/team.css. */

export function SectionHead({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="vt-team-head">
      <div>
        <h1>{title}</h1>
        {intro ? <p>{intro}</p> : null}
      </div>
      {children ? <div className="vt-team-actions">{children}</div> : null}
    </header>
  );
}

/** A titled block of a page. */
export function Block({
  title,
  intro,
  children,
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="vt-team-block" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {intro ? <p className="vt-team-note">{intro}</p> : null}
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="vt-team-field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="vt-team-error">
      {children}
    </p>
  ) : null;
}

/** A secret that is shown once, with a copy button. */
export function CopyOnce({ label, value, note }: { label: string; value: string; note?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="vt-team-secret">
      <label className="vt-team-field">
        <span>{label}</span>
        <input
          readOnly
          className="vt-team-input vt-team-mono"
          value={value}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <button
        type="button"
        className="vt-team-btn"
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? "Copied" : "Copy"}
      </button>
      {note ? <p className="vt-team-note">{note}</p> : null}
    </div>
  );
}

/** Asks before something that is hard to undo, in place, without a pop-up. */
export function ConfirmButton({
  children,
  question,
  confirm,
  onConfirm,
}: {
  children: ReactNode;
  question: string;
  confirm: string;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={() => setAsking(true)}>
        {children}
      </button>
    );
  }
  return (
    <span className="vt-team-confirm" role="group" aria-label={question}>
      <span>{question}</span>
      <button
        type="button"
        autoFocus
        className="vt-team-btn vt-team-btn--danger"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirm}
      </button>
      <button type="button" className="vt-team-btn vt-team-btn--quiet" onClick={() => setAsking(false)}>
        Keep
      </button>
    </span>
  );
}

/** Loads something when shown, and again when asked. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>): {
  data: T | null;
  error: string | null;
  reload: () => void;
} {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({
    data: null,
    error: null,
  });
  const [round, setRound] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    load(stop.signal).then(
      (data) => !stop.signal.aborted && setState({ data, error: null }),
      (err: unknown) =>
        !stop.signal.aborted &&
        setState((s) => ({ ...s, error: err instanceof Error ? err.message : "That didn't load." })),
    );
    return () => stop.abort();
  }, [load, round]);
  return { ...state, reload: useCallback(() => setRound((n) => n + 1), []) };
}

export function when(time: number | null): string {
  if (time === null) return "never";
  return new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
