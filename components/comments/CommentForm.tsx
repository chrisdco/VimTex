"use client";

import { useEffect, useId, useRef, useState } from "react";
import { commentEditor } from "@/lib/comments/editor";
import { MAX_TEXT } from "@/lib/comments/entries";

/** The @word being typed at the end of `before`, without the @. */
function mentionStart(before: string): string | null {
  return /(?:^|[\s(])@([^\s@]{0,32})$/.exec(before)?.[1] ?? null;
}

export function CommentForm({
  label,
  submitLabel,
  value,
  onChange,
  onSubmit,
  onCancel,
  names,
}: {
  label: string;
  submitLabel: string;
  value: string;
  onChange: (text: string) => void;
  /** Returns why it did not work, or null. */
  onSubmit: () => string | null;
  onCancel: () => void;
  /** People in the room who can be named with @. */
  names: readonly string[];
}) {
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);

  useEffect(() => {
    const focus = () => {
      const el = box.current;
      if (!el || document.activeElement === el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    };
    focus();
    // Once more: a closing palette gives focus back to where it was.
    const timer = window.setTimeout(focus, 30);
    return () => window.clearTimeout(timer);
  }, []);

  const submit = () => setProblem(onSubmit());
  const matches =
    typed === null
      ? []
      : names.filter((n) => n.toLowerCase().startsWith(typed.toLowerCase())).slice(0, 6);

  const mention = (name: string) => {
    const el = box.current;
    if (!el || typed === null) return;
    const at = el.selectionStart - typed.length;
    const next = `${value.slice(0, at)}${name} ${value.slice(el.selectionStart)}`;
    if (next.length > MAX_TEXT) return;
    onChange(next);
    setTyped(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at + name.length + 1, at + name.length + 1);
    });
  };

  return (
    <form
      className="vt-comment-form"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      <textarea
        ref={box}
        id={id}
        className="vt-comment-form__box"
        rows={3}
        maxLength={MAX_TEXT}
        placeholder={`${label}. Maths goes in \\( \\) or $ $.`}
        value={value}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          setProblem(null);
          setTyped(mentionStart(event.target.value.slice(0, event.target.selectionStart)));
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            if (matches.length > 0) setTyped(null);
            // Back to the note, with what was written still here.
            else if (value.trim()) commentEditor()?.focus();
            else onCancel();
          }
        }}
      />
      {matches.length > 0 ? (
        <div className="vt-comment-form__names" role="group" aria-label="People here to mention">
          {matches.map((name) => (
            <button key={name} type="button" className="vt-comment-link" onClick={() => mention(name)}>
              @{name}
            </button>
          ))}
          <span>They are not notified.</span>
        </div>
      ) : null}
      {problem ? (
        <p id={`${id}-problem`} role="alert" className="vt-comment-form__problem">
          {problem}
        </p>
      ) : null}
      <div className="vt-comment-form__actions">
        <button type="submit" className="vt-btn vt-btn--solid" disabled={!value.trim()}>
          {submitLabel}
        </button>
        <button type="button" className="vt-btn vt-btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
