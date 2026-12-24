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
  vim: "The keys are Vim's: press i to write, Esc to stop. For ordinary keys, pick Standard in Preferences.",
  standard: "Just type. Maths goes in too: $x^2$, or \\frac{1}{2} on its own line. Vim keys are in Preferences.",
};

const STEPS = [
  { title: "Preview", body: "Split shows the finished page beside your text. Live shows it as you write." },
  { title: "Share", body: "Send the room link and friends can write in this note with you." },
  { title: "@vimothy", body: "The AI helper. Open Chat and ask @vimothy to change the note." },
];

/** The four first-visit tips — shared by this dialog and the first-join name step. */
export function OnboardingSteps({
  editorMode = "standard",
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
  editorMode = "standard",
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
          A shared page for writing maths notes live.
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
