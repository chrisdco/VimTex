"use client";

import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import "./check-steps.css";
import { ToolLabel } from "@/components/SidePanelHeader";
import { clearStepMarks, drawStepMarks } from "@/lib/check-steps/marks";
import {
  loadCheckSteps,
  subscribeCheckSteps,
  toggleCheckSteps,
} from "@/lib/check-steps/prefs";
import { useSharedMacros } from "@/lib/use-shared-macros";

/** Longer than the preview's own delay, so the equations are there to mark. */
const CHECK_DELAY_MS = 400;

const useCheckSteps = () =>
  useSyncExternalStore(subscribeCheckSteps, loadCheckSteps, () => false);

export function CheckStepsButton() {
  const on = useCheckSteps();
  return (
    <button
      type="button"
      className="vt-check-steps"
      aria-pressed={on}
      aria-label="Check steps"
      title="Try numbers in each line of a derivation, to see if it follows from the one before"
      onClick={() => toggleCheckSteps()}
    >
      <ToolLabel full="Check steps" short="Check" />
    </button>
  );
}

type Tip = { words: string; right: number; top?: number; bottom?: number };

export function CheckSteps({
  note,
  preview,
}: {
  note: string;
  preview: RefObject<HTMLElement | null>;
}) {
  const on = useCheckSteps();
  const macros = useSharedMacros();
  const [tip, setTip] = useState<Tip | null>(null);
  const [summary, setSummary] = useState("");

  useEffect(() => {
    if (!on) return;
    let stopped = false;
    const id = window.setTimeout(async () => {
      const { checkNote } = await import("@/lib/check-steps/derivation");
      if (stopped || !preview.current) return;
      const marks = checkNote(note);
      drawStepMarks(preview.current, marks);
      const count = (r: string) => marks.filter((m) => m.result === r).length;
      setSummary(
        marks.length
          ? `Steps checked: ${count("holds")} hold, ${count("differs")} do not hold, ${count("unknown")} can't be checked.`
          : "No steps to check. Write one display equation under another.",
      );
    }, CHECK_DELAY_MS);
    return () => {
      stopped = true;
      window.clearTimeout(id);
    };
    // `macros`: the same note says something else once a shared macro changes.
  }, [on, note, preview, macros]);

  useEffect(() => {
    const box = preview.current;
    if (!on || !box) return;
    const markOf = (event: Event) =>
      (event.target as Element | null)?.closest?.<HTMLElement>(".vt-step-mark") ?? null;
    let tipOpen = false;
    const hide = () => {
      tipOpen = false;
      setTip(null);
    };
    const place = (mark: HTMLElement) => {
      const r = mark.getBoundingClientRect();
      const right = Math.max(12, window.innerWidth - r.right);
      setTip({
        words: mark.dataset.words ?? "",
        right,
        ...(r.bottom > window.innerHeight - 140
          ? { bottom: window.innerHeight - r.top + 6 }
          : { top: r.bottom + 6 }),
      });
    };
    const show = (event: Event) => {
      const mark = markOf(event);
      if (!mark) return;
      // The equation behind it copies its TeX on hover and click.
      event.stopPropagation();
      place(mark);
      tipOpen = true;
    };
    // Tabbing to a mark out of view scrolls to it: its tip must come along.
    const scrolled = () => {
      const mark = document.activeElement;
      if (tipOpen && mark instanceof HTMLElement && mark.matches(".vt-step-mark")) {
        place(mark);
      } else hide();
    };
    const leave = (event: Event) => {
      if (markOf(event)) hide();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    // Capture, so the copy bar on the same box does not also react.
    box.addEventListener("pointerover", show, true);
    box.addEventListener("click", show, true);
    box.addEventListener("focusin", show);
    box.addEventListener("pointerout", leave);
    box.addEventListener("focusout", leave);
    box.addEventListener("scroll", scrolled, { passive: true });
    window.addEventListener("keydown", key);
    return () => {
      box.removeEventListener("pointerover", show, true);
      box.removeEventListener("click", show, true);
      box.removeEventListener("focusin", show);
      box.removeEventListener("pointerout", leave);
      box.removeEventListener("focusout", leave);
      box.removeEventListener("scroll", scrolled);
      window.removeEventListener("keydown", key);
      hide();
      clearStepMarks(box);
    };
  }, [on, preview]);

  if (!on) return null;
  return (
    <>
      <p className="sr-only" role="status">
        {summary}
      </p>
      {tip ? (
        <div
          className="vt-step-tip"
          aria-hidden
          style={{ right: tip.right, top: tip.top, bottom: tip.bottom }}
        >
          {tip.words.replace(/ = /g, "\u00a0=\u00a0")}
        </div>
      ) : null}
    </>
  );
}
