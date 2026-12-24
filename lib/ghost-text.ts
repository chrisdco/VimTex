/**
 * Local ghost-text suggestions (#55 Level A).
 * Pure heuristics — no model call. AI type-ahead can layer on later.
 */

import { parseNote } from "./render-note.ts";

export type GhostSuggestion = {
  /** Text to insert at the caret. */
  text: string;
  /** Caret offset where the ghost is shown (usually current head). */
  from: number;
};

const BEGIN_RE = /\\begin\{([A-Za-z*]+)\}$/;

/**
 * Suggest a closing `\end{…}` after a completed `\begin{env}` at the caret.
 */
export function suggestEndEnvironment(
  doc: string,
  head: number,
): GhostSuggestion | null {
  if (head <= 0 || head > doc.length) return null;
  const before = doc.slice(Math.max(0, head - 80), head);
  const match = before.match(BEGIN_RE);
  if (!match) return null;
  const env = match[1]!;
  const end = `\\end{${env}}`;
  // Don't suggest if the same end already follows immediately.
  const after = doc.slice(head, head + end.length + 8);
  if (after.includes(end)) return null;
  return { text: `\n${end}`, from: head };
}

/** The last `\[` or `\(` that is not the end of a row break, `\\[2pt]`. */
function lastOpener(text: string, token: string): number {
  let at = text.lastIndexOf(token);
  while (at > 0 && text[at - 1] === "\\") at = text.lastIndexOf(token, at - 2);
  return at;
}

/** Suggest closing math delimiters when an opener is unmatched before the caret. */
export function suggestMathCloser(
  doc: string,
  head: number,
): GhostSuggestion | null {
  if (head <= 0) return null;
  const before = doc.slice(0, head);
  const after = doc.slice(head);

  const openDisplay = lastOpener(before, "\\[");
  const closeDisplay = before.lastIndexOf("\\]");
  if (openDisplay > closeDisplay && !after.startsWith("\\]")) {
    return { text: "\\]", from: head };
  }

  const openInline = lastOpener(before, "\\(");
  const closeInline = before.lastIndexOf("\\)");
  if (openInline > closeInline && !after.startsWith("\\)")) {
    return { text: "\\)", from: head };
  }

  // The dollar just typed closed an equation: nothing is open.
  if (
    before.endsWith("$") &&
    parseNote(doc).some((seg) => seg.type === "math" && seg.dollar && seg.to === head)
  ) {
    return null;
  }

  if (/(^|[^\\$])\$\$$/.test(before) && !after.startsWith("$$")) {
    // Completed opener $$ at caret with no closer yet in the prefix after last $$.
    const last = before.lastIndexOf("$$");
    const afterOpen = before.slice(last + 2);
    if (!afterOpen.includes("$$")) {
      return { text: "$$", from: head };
    }
  }

  // Single $ — only right after an opener `$` (not an odd-count scan of the whole buffer).
  // `US$` and `5$` are money.
  if (/(^|[^\\$\p{L}\p{N}])\$$/u.test(before) && !after.startsWith("$")) {
    return { text: "$", from: head };
  }
  return null;
}

/** Best local suggestion for the caret, or null. */
export function computeGhostSuggestion(
  doc: string,
  head: number,
): GhostSuggestion | null {
  return (
    suggestEndEnvironment(doc, head) ?? suggestMathCloser(doc, head) ?? null
  );
}
