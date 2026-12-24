"use client";

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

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

/** A label, its control and a hint. The hint describes the control; it is not part of its name. */
export function Field({
  label,
  hint,
  controlId,
  children,
}: {
  label: string;
  hint?: ReactNode;
  /** The control's id, when it sits inside another element. */
  controlId?: string;
  children: ReactNode;
}) {
  const id = useId();
  const control = isValidElement<{ id?: string; "aria-describedby"?: string }>(children)
    ? cloneElement(children, {
        id: children.props.id ?? id,
        "aria-describedby": hint ? `${id}-hint` : children.props["aria-describedby"],
      })
    : children;
  const name = isValidElement<{ id?: string }>(control) ? control.props.id : undefined;
  return (
    <div className="vt-team-field">
      <label htmlFor={controlId ?? name}>{label}</label>
      {control}
      {hint ? <small id={`${id}-hint`}>{hint}</small> : null}
    </div>
  );
}

export function ErrorLine({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="vt-team-error">
      {children}
    </p>
  ) : null;
}

/** Says that something worked. Screen readers hear it too. */
export function StatusLine({ children }: { children: ReactNode }) {
  return (
    <span role="status" className="vt-team-status">
      {children}
    </span>
  );
}

/** Shown in place of a list that has nothing in it yet. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="vt-team-empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** A secret that is shown once, with a copy button. */
export function CopyOnce({ label, value, note }: { label: string; value: string; note?: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
    } catch {
      // No clipboard on plain http, or not allowed: select it for the keyboard.
      input.current?.focus();
    }
  };
  return (
    <div className="vt-team-secret">
      <label className="vt-team-field">
        <span>{label}</span>
        <input
          ref={input}
          readOnly
          className="vt-team-input vt-team-mono"
          value={value}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
      <button type="button" className="vt-team-btn" onClick={() => void copy()}>
        {copied === value ? "Copied" : "Copy"}
      </button>
      {note ? <p className="vt-team-note">{note}</p> : null}
    </div>
  );
}

/** A question with two answers. Focus starts on the safe one, and Escape gives it. */
export function Ask({
  question,
  confirm,
  onConfirm,
  onCancel,
}: {
  question: ReactNode;
  confirm: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  return (
    <span
      className="vt-team-confirm"
      role="group"
      aria-labelledby={id}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <span id={id}>{question}</span>
      <button type="button" className="vt-team-btn vt-team-btn--danger" onClick={onConfirm}>
        {confirm}
      </button>
      <button type="button" autoFocus className="vt-team-btn vt-team-btn--quiet" onClick={onCancel}>
        Keep
      </button>
    </span>
  );
}

/** Asks before something that is hard to undo, in place, without a pop-up. */
export function ConfirmButton({
  children,
  question,
  confirm,
  onConfirm,
  outlined = false,
}: {
  /** With a border, for a button that stands alone instead of at the end of a row. */
  outlined?: boolean;
  children: ReactNode;
  question: string;
  confirm: string;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !asking) button.current?.focus();
    wasAsking.current = asking;
  }, [asking]);
  if (!asking) {
    return (
      <button
        ref={button}
        type="button"
        className={outlined ? "vt-team-btn" : "vt-team-btn vt-team-btn--quiet"}
        onClick={() => setAsking(true)}
      >
        {children}
      </button>
    );
  }
  return (
    <Ask
      question={question}
      confirm={confirm}
      onCancel={() => setAsking(false)}
      onConfirm={() => {
        setAsking(false);
        onConfirm();
      }}
    />
  );
}

/** Runs one change at a time and keeps what went wrong. Resolves to whether it worked. */
export function useAction(): {
  busy: boolean;
  error: string | null;
  run: (work: () => Promise<unknown>) => Promise<boolean>;
} {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });
  const run = useCallback(async (work: () => Promise<unknown>) => {
    setState({ busy: true, error: null });
    try {
      await work();
      setState({ busy: false, error: null });
      return true;
    } catch (err) {
      setState({ busy: false, error: err instanceof Error ? err.message : "That didn't work." });
      return false;
    }
  }, []);
  return { ...state, run };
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

/** "5 minutes ago", or the date when it is longer ago. */
export function ago(time: number | null, now: number): string {
  if (time === null) return "never";
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.floor(minutes / (24 * 60));
  if (days < 7) return days === 1 ? "yesterday" : `${days} days ago`;
  return new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
