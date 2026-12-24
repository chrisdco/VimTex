"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { patchBlocks } from "@/components/LatexPreview";
import {
  buildViewUrl,
  parseEmbedLink,
  withoutEditKey,
  type EmbedTheme,
} from "@/lib/embed-link";
import {
  EmbedViewer,
  type EmbedPhase,
  type EmbedSnapshot,
} from "@/lib/embed-viewer";
import { renderNoteBlocks } from "@/lib/render-note";
import { subscribeSketches } from "@/lib/sketch-store";
import "@/components/sketch/sketch.css";
import { readNoteMacros } from "@/lib/shared-macros";

type Problem = { title: string; detail: string };

const PROBLEMS: Partial<Record<EmbedPhase | "bad-link", Problem>> = {
  "bad-link": {
    title: "This embed link is incomplete",
    detail: "Copy the embed code again from Share in the VimTex room.",
  },
  denied: {
    title: "This embed link does not open the note",
    detail:
      "The link may be cut short, or the room may be gone. Copy the embed code again from Share in the VimTex room.",
  },
  expired: {
    title: "This note has expired",
    detail: "Its room reached its time limit, so there is nothing left to show.",
  },
  locked: {
    title: "This note has a password",
    detail: "Embeds cannot ask for passwords. Open it in VimTex to unlock it.",
  },
  unavailable: {
    title: "Cannot reach this note right now",
    detail: "You may be offline, or VimTex may be down. Still trying.",
  },
  full: {
    title: "This room is full of readers",
    detail:
      "No more people can read along right now. This page will try again by itself.",
  },
};

const STATUS: Partial<Record<EmbedPhase, string>> = {
  loading: "Connecting…",
  live: "Live",
  offline: "Offline. Showing the last text received",
  unavailable: "Trying again…",
  full: "Waiting for a free place",
};

export function EmbedView() {
  const [theme, setTheme] = useState<EmbedTheme>("auto");
  const [openUrl, setOpenUrl] = useState<string | null>(null);
  const [badLink, setBadLink] = useState(false);
  const [state, setState] = useState<EmbedSnapshot>({
    phase: "loading",
    text: null,
  });

  useLayoutEffect(() => {
    setTheme(parseEmbedLink(window.location.href).theme);
  }, []);

  useEffect(() => {
    const target = parseEmbedLink(window.location.href);
    if (target.hadEditKey) {
      window.history.replaceState(null, "", withoutEditKey(window.location.href));
    }
    const reload = () => window.location.reload();
    window.addEventListener("hashchange", reload);
    let viewer: EmbedViewer | null = null;
    if (target.roomId && target.viewToken) {
      setOpenUrl(
        buildViewUrl(window.location.origin, target.roomId, target.viewToken),
      );
      viewer = new EmbedViewer(target.roomId, target.viewToken, setState);
    } else {
      setBadLink(true);
    }
    return () => {
      window.removeEventListener("hashchange", reload);
      viewer?.destroy();
    };
  }, []);

  // A reader who loses their place keeps the text they already have.
  const keepsText = state.phase === "full" && state.text != null;
  const problem = keepsText
    ? undefined
    : PROBLEMS[badLink ? "bad-link" : state.phase];
  const status = badLink
    ? undefined
    : keepsText
      ? "Room full of readers. Showing the last text received"
      : STATUS[state.phase];
  const showLink = openUrl && state.phase !== "denied" && state.phase !== "expired";

  return (
    <div className="vt-connect vt-embed" data-theme={theme}>
      <main className="vt-embed__body" tabIndex={0} aria-label="Shared note">
        {problem ? (
          <div className="vt-embed__notice" role="status">
            <h1>{problem.title}</h1>
            <p>{problem.detail}</p>
          </div>
        ) : state.text == null ? (
          <div className="vt-embed__skeleton" aria-hidden>
            <span />
            <span />
            <span />
          </div>
        ) : state.text.trim() ? (
          <NoteBody text={state.text} />
        ) : (
          <p className="vt-embed__empty">
            Nothing written yet. It will appear here as it is typed.
          </p>
        )}
      </main>
      {status || showLink ? (
        <footer className="vt-embed__bar">
          <span className="vt-embed__status" data-phase={state.phase} role="status">
            {status}
          </span>
          {showLink ? (
            <a href={openUrl} target="_blank" rel="noopener noreferrer">
              Open in VimTex
            </a>
          ) : null}
        </footer>
      ) : null}
    </div>
  );
}

/** Rendered note; only the blocks that changed are replaced. */
export function NoteBody({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const shown = useRef<string[]>([]);
  const [drawn, setDrawn] = useState(0);
  useEffect(() => subscribeSketches(() => setDrawn((n) => n + 1)), []);

  useEffect(() => {
    const id = window.setTimeout(
      () => {
        if (!ref.current) return;
        readNoteMacros(text);
        const next = renderNoteBlocks(text);
        patchBlocks(ref.current, shown.current, next);
        shown.current = next;
      },
      shown.current.length === 0 ? 0 : 75,
    );
    return () => window.clearTimeout(id);
  }, [text, drawn]);

  return <div ref={ref} className="latex-preview" />;
}
