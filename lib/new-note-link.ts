/**
 * "Open in VimTex" links: `/new#tex=<encoded text>&title=<encoded title>`.
 *
 * Anyone can write such a link, so the content is untrusted: it is size
 * limited, decoded strictly, cleaned of control characters, and only ever
 * shown and stored as note text. Nothing is created until the person confirms.
 */

import { prepareImportedNote } from "./import-note.ts";

/** Decoded text limit, in UTF-8 bytes. */
export const NEW_NOTE_MAX_BYTES = 100_000;
/** Percent-encoding triples a byte at worst; refuse longer links undecoded. */
const MAX_FRAGMENT_CHARS = NEW_NOTE_MAX_BYTES * 3 + 2_000;
export const NEW_NOTE_TITLE_MAX = 120;

export type NewNoteLink =
  | { ok: true; content: string; title: string; convertedDollarMath: boolean }
  | { ok: false; reason: "empty" | "too_large" | "damaged" };

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** One form field, decoded strictly; throws URIError on a broken escape. */
function readField(fragment: string, name: string): string {
  for (const part of fragment.split("&")) {
    const eq = part.indexOf("=");
    if (eq === -1 || part.slice(0, eq) !== name) continue;
    return decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " "));
  }
  return "";
}

function cleanText(text: string): string {
  // Keep tab and newlines; drop the other control characters.
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

export function cleanTitle(raw: string): string {
  const oneLine = raw
    // Control characters, and marks that can reorder the text around them.
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(oneLine).slice(0, NEW_NOTE_TITLE_MAX).join("");
}

/** Notes have no title field; the first heading is the title (FORMAT.md). */
function withTitle(content: string, title: string): string {
  if (!title || /\\title\{/.test(content)) return content;
  if (/^\s*#{1,6}\s/.test(content)) return content;
  return `# ${title}\n\n${content}`;
}

export function parseNewNoteLink(hash: string): NewNoteLink {
  const fragment = hash.startsWith("#") ? hash.slice(1) : hash;
  if (fragment.length > MAX_FRAGMENT_CHARS) {
    return { ok: false, reason: "too_large" };
  }
  let rawText: string;
  let title: string;
  try {
    rawText = readField(fragment, "tex");
    title = cleanTitle(readField(fragment, "title"));
  } catch {
    return { ok: false, reason: "damaged" };
  }
  if (byteLength(rawText) > NEW_NOTE_MAX_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  const prepared = prepareImportedNote(cleanText(rawText));
  if (!prepared.content.trim()) return { ok: false, reason: "empty" };
  return {
    ok: true,
    content: withTitle(prepared.content, title),
    title,
    convertedDollarMath: prepared.convertedDollarMath,
  };
}

export function buildNewNoteUrl(
  origin: string,
  note: { tex: string; title?: string },
): string {
  const title = note.title?.trim();
  return (
    `${new URL("/new", origin)}#tex=${encodeURIComponent(note.tex)}` +
    (title ? `&title=${encodeURIComponent(title)}` : "")
  );
}
