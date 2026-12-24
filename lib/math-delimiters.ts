/**
 * Convert between VimTex math delimiters `\( \)` / `\[ \]` and
 * Markdown/Obsidian/GitHub `$` / `$$`. Does not rewrite bare math.
 */

import { parseNote } from "./render-note.ts";

/**
 * `$x$` / `$$x$$` → `\(x\)` / `\[x\]`, for the dollars a note reads as maths
 * (docs/FORMAT.md §3.1). Prices, `\$` and code are left alone.
 */
export function markdownDollarsToVimtex(text: string): string {
  if (!text.includes("$")) return text;
  let out = "";
  let at = 0;
  for (const seg of parseNote(text)) {
    if (seg.type !== "math" || !seg.dollar) continue;
    out += text.slice(at, seg.from);
    out += seg.display ? `\\[${seg.content}\\]` : `\\(${seg.content}\\)`;
    at = seg.to;
  }
  return out + text.slice(at);
}

/** The same for a LaTeX file, where every bare `$` is maths: `$ x $` too. */
export function texDollarsToVimtex(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "\\" && text[i + 1] === "$") {
      out += "\\$";
      i += 2;
      continue;
    }
    if (text.startsWith("$$", i)) {
      const close = text.indexOf("$$", i + 2);
      if (close === -1) {
        out += text[i]!;
        i += 1;
        continue;
      }
      out += `\\[${text.slice(i + 2, close)}\\]`;
      i = close + 2;
      continue;
    }
    if (text[i] === "$") {
      const close = text.indexOf("$", i + 1);
      if (close === -1) {
        out += text[i]!;
        i += 1;
        continue;
      }
      out += `\\(${text.slice(i + 1, close)}\\)`;
      i = close + 1;
      continue;
    }
    out += text[i]!;
    i += 1;
  }
  return out;
}

/** Code spans and fences, escapes, then the dollars themselves. */
const LITERAL_DOLLAR = /```[\s\S]*?```|`[^`\n]*`|\\[\s\S]|\$/g;

/**
 * `\(x\)` / `\[x\]` → `$x$` / `$$x$$`. A price becomes `\$5`, or the next
 * equation's dollar would close it. Markdown wants no space inside `$…$`.
 */
export function vimtexToMarkdownDollars(text: string): string {
  let out = "";
  let at = 0;
  const prose = (to: number) =>
    text
      .slice(at, to)
      .replace(LITERAL_DOLLAR, (m) => (m === "$" ? "\\$" : m));
  for (const seg of parseNote(text)) {
    if (seg.type !== "math" || seg.bodyFrom === seg.from) continue;
    out += prose(seg.from);
    out += seg.display ? `$$${seg.content}$$` : `$${seg.content.trim()}$`;
    at = seg.to;
  }
  return out + prose(text.length);
}
