"use client";

import { useEffect, useRef, useState } from "react";
import { NoteBody } from "@/components/connect/EmbedView";
import { createRoomWithText } from "@/lib/create-room-with-text";
import { definesMacros } from "@/lib/math-limits";
import {
  NEW_NOTE_MAX_BYTES,
  parseNewNoteLink,
  type NewNoteLink,
} from "@/lib/new-note-link";

const PROBLEMS = {
  empty: {
    title: "This link has no text in it",
    detail: "A link that opens a note puts the text after #tex= in the address.",
  },
  too_large: {
    title: "This text is too long for a link",
    detail: `Links can carry up to ${NEW_NOTE_MAX_BYTES / 1000} KB. Start a new note and import the file instead.`,
  },
  damaged: {
    title: "This link is damaged",
    detail:
      "Part of the text could not be read, so nothing was opened. Copy the link again from where you found it.",
  },
} as const;

const HEAVY_CHARS = 20_000;

function isHeavy(content: string): boolean {
  return content.length > HEAVY_CHARS || definesMacros(content);
}

export function NewNoteConfirm() {
  const [link, setLink] = useState<NewNoteLink | null>(null);
  const [view, setView] = useState<"preview" | "source">("preview");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    const read = () => {
      if (started.current) return;
      const next = parseNewNoteLink(window.location.hash);
      // Heavy maths can slow the page down: show the text and let them choose.
      if (next.ok && isHeavy(next.content)) setView("source");
      setLink(next);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const create = async () => {
    if (!link?.ok || started.current) return;
    started.current = true;
    setBusy(true);
    setError(null);
    try {
      const href = await createRoomWithText(link.content, window.location.origin);
      // Replace, so Back does not return here and make a second room.
      window.location.replace(href);
    } catch (err) {
      started.current = false;
      setBusy(false);
      setError(err instanceof Error ? err.message : "Could not create the note.");
    }
  };

  const problem = link && !link.ok ? PROBLEMS[link.reason] : null;

  return (
    <div className="vt-connect vt-new" data-theme="auto">
      <main className="vt-new__card">
        <p className="vt-new__brand">VimTex</p>
        {problem ? (
          <>
            <h1>{problem.title}</h1>
            <p className="vt-new__detail">{problem.detail}</p>
            <div className="vt-new__actions">
              {/* Full load: the app picks its shell on a clean `/`. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a className="vt-new__primary" href="/">
                Start an empty note
              </a>
            </div>
          </>
        ) : (
          <>
            <h1>Open this text as a new note?</h1>
            <p className="vt-new__detail">
              This text came from a link. Check it before you go on. A new
              shared room will be made, and only people you send its link to
              can open it.
            </p>
            {link?.ok ? (
              <>
                <div className="vt-new__toggle" role="group" aria-label="Show">
                  {(["preview", "source"] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={view === kind}
                      onClick={() => setView(kind)}
                    >
                      {kind === "preview" ? "Preview" : "Source"}
                    </button>
                  ))}
                </div>
                <div className="vt-new__text" tabIndex={0} aria-label="Note text">
                  {view === "preview" ? (
                    <NoteBody text={link.content} />
                  ) : (
                    <pre>{link.content}</pre>
                  )}
                </div>
                {link.convertedDollarMath ? (
                  <p className="vt-new__detail">
                    Maths written with $ signs was changed to \( \) and \[ \],
                    which VimTex uses.
                  </p>
                ) : null}
              </>
            ) : (
              <div className="vt-new__text" aria-hidden />
            )}
            {error ? (
              <p className="vt-new__error" role="alert">
                {error} Nothing was lost. Try again.
              </p>
            ) : null}
            <div className="vt-new__actions">
              <button
                type="button"
                className="vt-new__primary"
                disabled={busy || !link?.ok}
                onClick={() => void create()}
              >
                {busy ? "Creating…" : "Create note"}
              </button>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a className="vt-new__secondary" href="/">
                Start empty instead
              </a>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
