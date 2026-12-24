"use client";

import { useEffect, useRef, useState } from "react";
import type { CommentRequest } from "@/components/comments/CommentsHost";
import { caretOffset, goToRange } from "@/components/comments/go-to-comment";
import { useComments } from "@/components/comments/use-comments";
import { drawCommentMarks } from "@/lib/cm-comments";
import { watchCommentEditor } from "@/lib/comments/editor";
import { nextThread, type CommentsSnapshot } from "@/lib/comments/store";
import { notify } from "@/lib/toasts";

function draw(
  view: Parameters<typeof drawCommentMarks>[0],
  { threads, draft, activeId }: CommentsSnapshot,
): void {
  const marks = threads
    .filter((t) => t.range && (!t.resolved || t.id === activeId))
    .map((t) => ({ id: t.id, ...t.range!, active: t.id === activeId }));
  if (draft?.range) marks.push({ id: "", ...draft.range, active: true });
  drawCommentMarks(view, marks);
}

/** Loaded once a room has comments: draws the marks and carries out actions. */
export function CommentsLive({
  request,
  onHandled,
  onOpenPanel,
}: {
  request: CommentRequest | null;
  onHandled: () => void;
  onOpenPanel: () => void;
}) {
  const { store, threads, draft, activeId } = useComments();
  const [said, setSaid] = useState("");
  const latest = useRef<CommentsSnapshot>({ threads, draft, activeId });

  useEffect(() => {
    const snapshot = { threads, draft, activeId };
    latest.current = snapshot;
    // Also runs when the editor is rebuilt, for example on a change of keys.
    return watchCommentEditor((view) => view && draw(view, latest.current));
  }, [threads, draft, activeId]);

  useEffect(() => {
    if (!store || !request) return;
    onHandled();
    const { action, range } = request;
    if (action.type === "add") {
      const problem = range ? store.startDraft(range) : "Open a note first.";
      if (problem) notify.info(problem);
      else onOpenPanel();
    } else if (action.type === "open") {
      onOpenPanel();
      if (action.id) store.setActive(action.id);
    } else if (action.type === "show") {
      store.setActive(action.id);
    } else {
      const next = nextThread(
        store.getSnapshot().threads,
        caretOffset(),
        action.type === "previous",
      );
      if (!next) {
        notify.info("There are no open comments in this note.");
        return;
      }
      goToRange(next.range!);
      store.setActive(next.id);
      const { name, text } = next.messages[0]!;
      const more = next.messages.length - 1;
      setSaid(
        `Line ${next.line}, ${name}: ${text.slice(0, 200)}${
          more ? `. ${more} ${more === 1 ? "reply" : "replies"}` : ""
        }`,
      );
    }
  }, [request, store, onHandled, onOpenPanel]);

  return (
    <p className="sr-only" role="status">
      {said}
    </p>
  );
}
