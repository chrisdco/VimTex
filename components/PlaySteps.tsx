"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import "./play-steps.css";
import { hasSteps, onPlaySteps, playSteps } from "@/lib/play-steps/find";

const StepPlayer = dynamic(
  () => import("@/components/StepPlayer").then((m) => m.StepPlayer),
  { ssr: false },
);

export function PlayStepsButton({ note }: { note: string }) {
  if (!hasSteps(note)) return null;
  return (
    <button
      type="button"
      className="vt-play-steps"
      title="Show a derivation one line at a time"
      onClick={() => playSteps()}
    >
      Play steps
    </button>
  );
}

/** Waits for "Play steps", from the preview or the command palette. */
export function PlaySteps({ note }: { note: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => onPlaySteps(() => setOpen(true)), []);
  const close = useCallback(() => {
    setOpen(false);
    // Opened from the palette, which is gone by now: go back to the note.
    // Not on a touch screen, where that would bring up the keyboard.
    window.setTimeout(() => {
      if (document.activeElement !== document.body) return;
      if (window.matchMedia("(pointer: coarse)").matches) return;
      document.querySelector<HTMLElement>(".cm-content")?.focus({ preventScroll: true });
    }, 50);
  }, []);
  return open ? <StepPlayer note={note} onClose={close} /> : null;
}
