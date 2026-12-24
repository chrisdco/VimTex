"use client";

import { useEffect, useState } from "react";
import { ToolLabel } from "@/components/SidePanelHeader";
import { RecallDialog } from "@/components/lazy-dialogs";
import { findEditor, glideTo } from "@/lib/live-panes";
import { openRecall, subscribeOpenRecall } from "@/lib/ui-events";

export function RecallButton({ note }: { note: string }) {
  return (
    <button
      type="button"
      className="vt-check-steps vt-recall-open"
      aria-label="Test yourself"
      title="Turn this note into questions, to see what you remember"
      onClick={() => openRecall(note)}
    >
      <ToolLabel full="Test yourself" short="Test" />
    </button>
  );
}

/** Go to a place in the note, in whichever panes are on screen. */
function goTo(offset: number) {
  const view = findEditor();
  if (!view) return;
  const at = Math.min(offset, view.state.doc.length);
  view.dispatch({ selection: { anchor: at } });
  view.focus();
  glideTo(() => ({ offset: at, kind: "caret" }));
}

export function RecallHost() {
  // The note as it was when the test began: friends may go on typing.
  const [test, setTest] = useState<{ note: string; round: number } | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let timer = 0;
    const stop = subscribeOpenRecall((note) => {
      // After the command palette has closed and handed focus back.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setTest((last) => ({ note, round: (last?.round ?? 0) + 1 }));
        setOpen(true);
      }, 0);
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, []);

  const close = (then?: () => void) => {
    setOpen(false);
    window.setTimeout(() => {
      if (then) then();
      // Opened from something that is gone, such as the palette.
      else if (document.activeElement === document.body) findEditor()?.focus();
    }, 0);
  };

  return (
    <RecallDialog
      key={test?.round}
      open={open}
      note={test?.note ?? ""}
      onClose={() => close()}
      onGoTo={(find) =>
        close(() => goTo(find(findEditor()?.state.doc.toString() ?? "")))
      }
    />
  );
}
