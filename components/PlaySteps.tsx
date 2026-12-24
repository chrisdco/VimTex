"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import "./play-steps.css";
import { ToolLabel } from "@/components/SidePanelHeader";
import { hasSteps, onPlaySteps, playSteps } from "@/lib/play-steps/find";

const StepPlayer = dynamic(
  () => import("@/components/StepPlayer").then((m) => m.StepPlayer),
  { ssr: false },
);

export function PlayStepsButton({ note }: { note: string }) {
  const [has, setHas] = useState(() => hasSteps(note));
  // Reading a long note takes a moment, so wait for a pause in the typing.
  useEffect(() => {
    const timer = window.setTimeout(() => setHas(hasSteps(note)), 250);
    return () => window.clearTimeout(timer);
  }, [note]);
  if (!has) return null;
  return (
    <button
      type="button"
      className="vt-play-steps"
      aria-label="Play steps"
      title="Show a derivation one line at a time"
      onClick={() => playSteps()}
    >
      <ToolLabel full="Play steps" short="Play" />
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
