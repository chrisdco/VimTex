"use client";

import { runCommentAction } from "@/lib/ui-events";

/** Forge has no selection bar, so the one thing to do there is a button. */
export function CommentSelectionButton({
  anchor,
}: {
  anchor: { top: number; left: number } | null;
}) {
  if (!anchor) return null;
  return (
    <div
      className="vt-sel-actions vt-sel-actions--anchored"
      style={{ left: Math.max(8, anchor.left), top: Math.max(8, anchor.top) }}
    >
      <button
        type="button"
        className="vt-sel-actions__btn"
        onClick={() => runCommentAction({ type: "add" })}
      >
        Comment
      </button>
    </div>
  );
}
