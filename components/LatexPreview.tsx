"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";
import { useHasComments } from "@/components/comments/use-has-comments";
import { CheckSteps, CheckStepsButton } from "@/components/CheckSteps";
import { SidePanelHeader } from "@/components/SidePanelHeader";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { attachEquationCopyBar } from "@/lib/equation-copy-bar";
import { renderNoteBlocks } from "@/lib/render-note";
import { useSharedMacros } from "@/lib/use-shared-macros";

const CommentsPreview = dynamic(
  () => import("@/components/comments/CommentsPreview").then((m) => m.CommentsPreview),
  { ssr: false },
);

type LatexPreviewProps = {
  note: string;
  debounceMs?: number;
};

/** Replace only the run of blocks that differs, so untouched math stays put. */
export function patchBlocks(
  container: HTMLElement,
  prev: readonly string[],
  next: readonly string[],
): void {
  if (container.children.length !== prev.length) {
    container.innerHTML = next.join("");
    return;
  }
  let start = 0;
  const shared = Math.min(prev.length, next.length);
  while (start < shared && prev[start] === next[start]) start += 1;
  let end = 0;
  while (
    end < shared - start &&
    prev[prev.length - 1 - end] === next[next.length - 1 - end]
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
  template.innerHTML = added.join("");
  container.insertBefore(template.content, anchor);
}

export function LatexPreview({ note, debounceMs = 75 }: LatexPreviewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const shown = useRef<string[] | null>(null);
  const hasComments = useHasComments(useWorkspace());
  const macros = useSharedMacros();

  useEffect(() => {
    const update = () => {
      const container = scrollRef.current;
      if (!container) return;
      const next = renderNoteBlocks(note);
      patchBlocks(container, shown.current ?? [], next);
      shown.current = next;
    };
    if (shown.current === null) {
      update();
      return;
    }
    const id = window.setTimeout(update, debounceMs);
    return () => window.clearTimeout(id);
  }, [note, debounceMs, macros]);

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
