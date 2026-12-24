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
  const close = useCallback(() => setOpen(false), []);
  return open ? <StepPlayer note={note} onClose={close} /> : null;
}
