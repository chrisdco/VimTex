"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef } from "react";
import { useHasComments } from "@/components/comments/use-has-comments";
import { CheckSteps, CheckStepsButton } from "@/components/CheckSteps";
import { SidePanelHeader } from "@/components/SidePanelHeader";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { attachEquationCopyBar } from "@/lib/equation-copy-bar";
import { findEditor, textOf } from "@/lib/live-panes";
import { followCaret } from "@/lib/preview-follow";
import {
  parseDraft,
  renderMathToHtml,
  renderNoteParts,
  renderTexDraft,
  type NotePart,
  type NoteSegment,
} from "@/lib/render-note";
import {
  isWriting,
  subscribeWriting,
  writingSpotIn,
} from "@/lib/writing-spot";
import { useSharedMacros } from "@/lib/use-shared-macros";

const CommentsPreview = dynamic(
  () => import("@/components/comments/CommentsPreview").then((m) => m.CommentsPreview),
  { ssr: false },
);

type LatexPreviewProps = {
  note: string;
  /** Shortest time between two redraws. */
  minGapMs?: number;
};

/** Replace only the run of blocks that differs, so untouched math stays put. */
export function patchBlocks(
  container: HTMLElement,
  prev: readonly string[],
  next: readonly string[],
): void {
  const parts = (blocks: readonly string[]) =>
    blocks.map((html) => ({ html, key: html }));
  patchParts(container, parts(prev), parts(next));
}

type Block = Pick<NotePart, "html" | "key">;

function patchParts(
  container: HTMLElement,
  prev: readonly Block[],
  next: readonly Block[],
): void {
  if (container.children.length !== prev.length) {
    container.innerHTML = next.map((part) => part.html).join("");
    return;
  }
  let start = 0;
  const shared = Math.min(prev.length, next.length);
  while (start < shared && prev[start]!.key === next[start]!.key) start += 1;
  let end = 0;
  while (
    end < shared - start &&
    prev[prev.length - 1 - end]!.key === next[next.length - 1 - end]!.key
  ) {
    end += 1;
  }

  const anchor = container.children[prev.length - end] ?? null;
  for (let i = prev.length - end - 1; i >= start; i -= 1) {
    container.children[i]!.remove();
  }
  const added = next.slice(start, next.length - end);
  if (added.length === 0) return;
  const template = document.createElement("template");
  template.innerHTML = added.map((part) => part.html).join("");
  container.insertBefore(template.content, anchor);
}

type MathSegment = Extract<NoteSegment, { type: "math" }>;
type Good = { from: number; tex: string; html: string };

/** Same equation a few keystrokes apart, not another one in its place. */
function sameEquation(a: string, b: string): boolean {
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < shorter - start && a.at(-1 - end) === b.at(-1 - end)) end += 1;
  return shorter > 0 && (start + end) * 2 >= shorter;
}

/** Let the letter just typed reach the screen first. */
function afterPaint(run: () => void): void {
  let ran = false;
  const once = () => {
    if (ran) return;
    ran = true;
    run();
  };
  requestAnimationFrame(() => setTimeout(once));
  // Frames stop in a background tab.
  setTimeout(once, 100);
}

/** What an equation shows while someone is in the middle of writing it. */
function holdWith(good: Good | null) {
  return (seg: MathSegment): string | null => {
    const at = writingSpotIn(seg.from, seg.to, seg.open);
    if (at === null) return null;
    const draft = renderTexDraft(seg.content, seg.display, at - seg.bodyFrom);
    if (draft !== null) return draft;
    const known = good?.from === seg.from && sameEquation(good.tex, seg.content);
    return known ? good.html : "";
  };
}

export function LatexPreview({ note, minGapMs = 60 }: LatexPreviewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const hasComments = useHasComments(useWorkspace());
  const macros = useSharedMacros();
  const shown = useRef<{ note: string; parts: NotePart[] } | null>(null);
  const latest = useRef(note);
  const good = useRef<Good | null>(null);
  const pane = useRef<ReturnType<typeof followCaret> | null>(null);
  const timer = useRef<number | null>(null);
  const last = useRef({ at: 0, cost: 0 });
  const waits = useRef(0);

  const draw = useCallback(function draw() {
    timer.current = null;
    const container = scrollRef.current;
    if (!container) return;
    const started = performance.now();
    const text = latest.current;
    // The editor can be a key ahead of React. Drawing the older text with the
    // newer caret would take an unfinished equation for a wrong one. (A review
    // shows a text that never matches, so wait a moment and no longer.)
    const view = isWriting() ? findEditor() : null;
    if (view && textOf(view) !== text && waits.current < 3) {
      waits.current += 1;
      timer.current = window.setTimeout(draw, 8);
      return;
    }
    waits.current = 0;
    const parts = renderNoteParts(text, holdWith(good.current));
    patchParts(container, shown.current?.parts ?? [], parts);
    const edited = shown.current !== null && shown.current.note !== text;
    shown.current = { note: text, parts };
    for (const seg of parseDraft(text)) {
      if (seg.type !== "math") continue;
      if (writingSpotIn(seg.from, seg.to, seg.open) === null) continue;
      const { html, error } = renderMathToHtml(seg.content, seg.display);
      if (!error) good.current = { from: seg.from, tex: seg.content, html };
    }
    if (edited && isWriting()) pane.current?.follow();
    last.current = { at: started, cost: performance.now() - started };
  }, []);

  // Not a debounce: that would show nothing until a fast typist stops. The
  // gap grows with the note's cost, so drawing never crowds out typing.
  const schedule = useCallback(() => {
    if (timer.current !== null) return;
    const gap = Math.max(minGapMs, last.current.cost * 5);
    const wait = Math.max(0, last.current.at + gap - performance.now());
    timer.current = window.setTimeout(() => afterPaint(draw), wait);
  }, [minGapMs, draw]);

  useEffect(() => {
    latest.current = note;
    if (shown.current === null) draw();
    else if (shown.current.note !== note) schedule();
  }, [note, schedule, draw]);

  // A teammate changed a shared macro: the same text now draws differently.
  useEffect(() => {
    if (shown.current !== null) schedule();
  }, [macros, schedule]);

  // An equation settles, or is left unfinished: now say what is wrong with it.
  useEffect(() => subscribeWriting(schedule), [schedule]);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const following = followCaret(container, () => shown.current);
    pane.current = following;
    // Opened next to a caret far down the note: start there.
    following.follow();
    return () => {
      following.stop();
      pane.current = null;
    };
  }, []);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    return attachEquationCopyBar(container);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SidePanelHeader title="Preview" actions={<CheckStepsButton />} />
      <CheckSteps note={note} preview={scrollRef} />
      {hasComments ? <CommentsPreview note={note} preview={scrollRef} /> : null}
      {/* Contents are patched by the effect above, not by React. */}
      <div
        ref={scrollRef}
        className="latex-preview min-h-0 flex-1 overflow-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5"
      />
    </div>
  );
}
