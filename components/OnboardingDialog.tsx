"use client";

import { useEffect, useId, useRef } from "react";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import type { EditorMode } from "@/lib/editor-mode";

type OnboardingDialogProps = {
  open: boolean;
  onClose: () => void;
  editorMode?: EditorMode;
};

const EDIT_HINT: Record<EditorMode, string> = {
  vim: "Type in the editor. Esc then i for Insert mode.",
  standard: "Type in the editor. Switch to Vim in Preferences any time.",
};

const STEPS = [
  { title: "Preview", body: "Split shows live KaTeX; Live renders inline." },
  { title: "Share", body: "Copy the room link so peers join the same buffer." },
  { title: "@vimothy", body: "Open Chat and mention @vimothy to edit the note." },
];

/** The four first-visit tips — shared by this dialog and the first-join name step. */
export function OnboardingSteps({
  editorMode = "vim",
  className = "mt-4 space-y-3",
}: {
  editorMode?: EditorMode;
  className?: string;
}) {
  return (
    <ul className={className}>
      {[{ title: "Edit", body: EDIT_HINT[editorMode] }, ...STEPS].map((step) => (
        <li key={step.title}>
          <p className="text-sm font-medium text-ink">{step.title}</p>
          <p className="text-sm leading-5 text-body">{step.body}</p>
        </li>
      ))}
    </ul>
  );
}

export function OnboardingDialog({
  open,
  onClose,
  editorMode = "vim",
}: OnboardingDialogProps) {
  const titleId = useId();
  // Focus "Start editing" so keys don't reach the editor behind the dialog.
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, dialogRef);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={dialogRef}
      className="vt-overlay fixed inset-0 z-50 flex items-end justify-center bg-canvas/80 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] backdrop-blur-sm sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="vt-dialog vt-elevated w-full max-w-sm rounded-[var(--radius-sm)] p-6"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <p id={titleId} className="vt-caption text-ink">
          Welcome to VimTex
        </p>
        <p className="mt-2 text-sm leading-5 text-body">
          Ephemeral Vim + LaTeX scratchpad. Thirty seconds to start:
        </p>
        <OnboardingSteps editorMode={editorMode} />
        <div className="mt-5">
          <button
            data-autofocus
            type="button"
            onClick={onClose}
            className="vt-pill vt-pill--solid vt-pill--label min-w-[7.5rem]"
          >
            Start editing
          </button>
        </div>
      </div>
    </div>
  );
}
