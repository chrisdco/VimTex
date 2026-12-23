"use client";

import { useEffect, type RefObject } from "react";
import "./comments.css";
import { useComments } from "@/components/comments/use-comments";
import type { CommentThread } from "@/lib/comments/store";
import { equationsOf } from "@/lib/live-panes";
import { runCommentAction } from "@/lib/ui-events";

/** Longer than the preview's own delay, so the equations are there to mark. */
const DELAY_MS = 200;

function clear(preview: HTMLElement): void {
  preview.querySelectorAll(".vt-comment-mark").forEach((el) => el.remove());
  preview
    .querySelectorAll(".vt-has-comment")
    .forEach((el) => el.classList.remove("vt-has-comment"));
}

function draw(preview: HTMLElement, note: string, threads: readonly CommentThread[]): void {
  clear(preview);
  const equations = equationsOf(note);
  const rendered = preview.querySelectorAll<HTMLElement>(".vt-tex-src");
  // The preview is behind the text; the next change draws again.
  if (rendered.length !== equations.length) return;
  equations.forEach(({ from, to }, i) => {
    const here = threads.filter(
      (t) => t.range && !t.resolved && t.range.from < to && t.range.to > from,
    );
    if (here.length === 0) return;
    const el = rendered[i]!;
    el.classList.add("vt-has-comment");
    if (!el.classList.contains("katex-display-wrap")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "vt-comment-mark";
    button.setAttribute(
      "aria-label",
      here.length === 1 ? "Open the comment on this equation" : `Open ${here.length} comments on this equation`,
    );
    button.addEventListener("click", (event) => {
      // The equation behind it copies its TeX on click.
      event.stopPropagation();
      runCommentAction({ type: "open", id: here[0]!.id });
    });
    el.append(button);
  });
}

/** Marks commented equations in the preview. Plain text is marked in the editor only. */
export function CommentsPreview({
  note,
  preview,
}: {
  note: string;
  preview: RefObject<HTMLElement | null>;
}) {
  const { threads } = useComments();
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (preview.current) draw(preview.current, note, threads);
    }, DELAY_MS);
    return () => window.clearTimeout(id);
  }, [note, threads, preview]);
  useEffect(() => {
    const el = preview.current;
    return () => {
      if (el) clear(el);
    };
  }, [preview]);
  return null;
}
