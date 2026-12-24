"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { useHasComments } from "@/components/comments/use-has-comments";
import { useWorkspace } from "@/components/workspace/WorkspaceContext";
import { commentEditor } from "@/lib/comments/editor";
import { findEquationScope } from "@/lib/render-note";
import {
  runCommentAction,
  subscribeCommentAction,
  type CommentAction,
} from "@/lib/ui-events";

const CommentsLive = dynamic(
  () => import("@/components/comments/CommentsLive").then((m) => m.CommentsLive),
  { ssr: false },
);

/** What to comment on: the selection, else the equation, else the line. */
function rangeToComment(): { from: number; to: number } | null {
  const view = commentEditor();
  if (!view) return null;
  const { from, to } = view.state.selection.main;
  if (from !== to) return { from, to };
  const equation = findEquationScope(view.state.doc.toString(), from, to);
  if (equation) return { from: equation.from, to: equation.to };
  const line = view.state.doc.lineAt(from);
  return { from: line.from, to: line.to };
}

export type CommentRequest = {
  action: CommentAction;
  range: { from: number; to: number } | null;
};

export function CommentsHost({
  panelOpen,
  onOpenPanel,
}: {
  panelOpen: boolean;
  onOpenPanel: () => void;
}) {
  const workspace = useWorkspace();
  const hasComments = useHasComments(workspace);
  const [request, setRequest] = useState<CommentRequest | null>(null);

  useEffect(
    () =>
      subscribeCommentAction((action) => {
        // Read now: ending Vim's visual mode moves the selection.
        const range = action.type === "add" ? rangeToComment() : null;
        setRequest({ action, range });
      }),
    [],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey) return;
      // On many keyboards AltGr types a letter and also reports Ctrl+Alt.
      if (event.getModifierState("AltGraph")) return;
      const type = ({ KeyM: "add", KeyN: "next", KeyP: "previous" } as const)[
        event.code as "KeyM"
      ];
      if (!type) return;
      event.preventDefault();
      runCommentAction({ type });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  if (!workspace || !(hasComments || panelOpen || request)) return null;
  return (
    <CommentsLive
      request={request}
      onHandled={() => setRequest(null)}
      onOpenPanel={onOpenPanel}
    />
  );
}
