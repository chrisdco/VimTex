"use client";

import { useEffect, useState } from "react";
import { loadUnsent } from "@/lib/unsent-edits";

/** Text typed here that never reached the room, shown when the room can't open. */
export function KeptText({
  roomId,
  roomGone = false,
}: {
  roomId?: string | null;
  roomGone?: boolean;
}) {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const kept = roomId ? loadUnsent(roomId) : null;
    setText(kept && !kept.sent ? kept.text : "");
  }, [roomId]);

  if (!text.trim()) return null;
  return (
    <section className="mt-5 flex w-full max-w-lg flex-col gap-2 text-left">
      <p className="text-sm text-body">
        {roomGone
          ? "Your last changes never reached the room, but they are kept in this browser:"
          : "Your last changes are kept in this browser. They go back into the room when it opens."}
      </p>
      <textarea
        readOnly
        value={text}
        rows={8}
        aria-label="Your note, kept in this browser"
        className="w-full resize-y rounded border border-hairline bg-canvas p-3 font-mono text-xs text-ink"
      />
      <button
        type="button"
        className="vt-btn self-start"
        onClick={() => {
          void navigator.clipboard
            .writeText(text)
            .then(() => setCopied(true))
            .catch(() => setCopied(false));
        }}
      >
        {copied ? "Copied" : "Copy text"}
      </button>
    </section>
  );
}
