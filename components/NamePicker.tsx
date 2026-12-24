"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { OnboardingSteps } from "@/components/OnboardingDialog";
import type { EditorMode } from "@/lib/editor-mode";

type NamePickerProps = {
  initialName?: string;
  open: boolean;
  onSubmit: (name: string) => void;
  onCancel?: () => void;
  /** When true, Escape / Cancel closes without requiring a name. */
  allowSkip?: boolean;
  /**
   * First visit: fold the welcome tips into this step so a new visitor sees one
   * dialog (name + tips + "Start editing") instead of two in a row.
   */
  welcome?: { editorMode: EditorMode } | null;
};

export function NamePicker({
  initialName = "",
  open,
  onSubmit,
  onCancel,
  allowSkip = false,
  welcome = null,
}: NamePickerProps) {
  const [value, setValue] = useState(initialName);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const nameLabelId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    setValue(initialName);
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(t);
  }, [open, initialName]);

  if (!open) return null;

  const trimmed = value.trim();
  const canSubmit = trimmed.length > 0;

  const submit = () => {
    if (!canSubmit) return;
    onSubmit(trimmed.slice(0, 32));
  };

  return (
    <div
      ref={dialogRef}
      className="vt-overlay fixed inset-0 z-50 flex items-end justify-center bg-canvas/80 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === "Escape" && allowSkip) {
          e.preventDefault();
          onCancel?.();
        }
      }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && allowSkip) onCancel?.();
      }}
    >
      <div
        className="vt-dialog vt-elevated max-h-full w-full max-w-sm overflow-y-auto rounded-[var(--radius-sm)] p-6"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {welcome ? (
          <>
            <p id={titleId} className="vt-caption text-ink">
              Welcome to VimTex
            </p>
            <p className="mt-2 text-sm leading-5 text-body">
              A shared page for writing maths notes live.
            </p>
            <p id={nameLabelId} className="mt-5 text-sm font-medium text-ink">
              Your name
            </p>
            <p className="text-sm leading-5 text-body">
              Other people in the room see it by your cursor.
            </p>
          </>
        ) : (
          <>
            <p id={titleId} className="vt-caption text-ink">
              Display name
            </p>
            <p className="mt-2 text-sm leading-5 text-body">
              Other people in the room see it by your cursor.
            </p>
          </>
        )}
        <input
          ref={inputRef}
          type="text"
          value={value}
          maxLength={32}
          placeholder="e.g. Axion"
          aria-labelledby={welcome ? nameLabelId : titleId}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          className={`${welcome ? "mt-2" : "mt-4"} min-h-[var(--touch-min)] w-full rounded-[var(--radius-sm)] border border-hairline bg-canvas-soft px-4 py-3 text-base text-ink outline-none placeholder:text-mute focus:border-body-mid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus`}
          autoComplete="nickname"
          spellCheck={false}
          enterKeyHint="done"
        />
        {welcome ? (
          <OnboardingSteps
            editorMode={welcome.editorMode}
            className="mt-5 space-y-2.5 border-t border-hairline pt-4"
          />
        ) : null}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={submit}
            className="vt-pill vt-pill--solid vt-pill--label min-w-[7.5rem]"
          >
            {allowSkip ? "Save" : welcome ? "Start editing" : "Join room"}
          </button>
          {allowSkip ? (
            <button
              type="button"
              onClick={() => onCancel?.()}
              className="vt-pill vt-pill--ghost vt-pill--label"
            >
              Cancel
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
