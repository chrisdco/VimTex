import { deriveDocumentTitle } from "./document-title.ts";
import { commandsToStars } from "./emphasis-convert.ts";
import { vimtexToMarkdownDollars } from "./math-delimiters.ts";
import {
  definitionOf,
  expandMacros,
  macrosUsed,
  namesDefinedIn,
  withoutMacroBlock,
  type Macro,
  type MacroSet,
} from "./macros.ts";
import {
  emphasisIn,
  equationsOf,
  isBuiltInCommand,
  listItemsIn,
  parseNote,
  renderNoteToHtml,
} from "./render-note.ts";
import { sharedMacros } from "./shared-macros.ts";
import { sketchesToMarkdown, sketchesToTex } from "./sketch.ts";
import { SKETCH_MIME, sketchClipFor } from "./sketch-clipboard.ts";
import { readSketch } from "./sketch-store.ts";

export const PRINT_ROOT_ID = "vt-print-root";

function triggerDownload(
  content: string,
  filename: string,
  mime: string,
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const HAS_DOCUMENT_ENV = /\\begin\{document\}/i;

/** Escape TeX specials in prose; leave commands and `%` comments alone. */
export function escapeOverleafText(text: string): string {
  return text.split("\n").map(escapeOverleafLine).join("\n");
}

function escapeOverleafLine(line: string): string {
  const heading = /^(#{1,6})[ \t]+(.+?)[ \t]*$/.exec(line);
  if (heading) {
    const depth = heading[1]!.length;
    const cmd =
      depth <= 1 ? "section" : depth === 2 ? "subsection" : "subsubsection";
    // A comment runs to the end of the line, and would take the closing brace.
    const comment = heading[2]!.search(/(?<!\\)%/);
    const words = comment === -1 ? heading[2]! : heading[2]!.slice(0, comment).trimEnd();
    return `\\${cmd}*{${escapeOverleafChars(words)}}${comment === -1 ? "" : heading[2]!.slice(comment)}`;
  }
  return escapeOverleafChars(line);
}

function escapeOverleafChars(line: string): string {
  let out = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === "%" && (i === 0 || line[i - 1] !== "\\")) {
      out += line.slice(i);
      break;
    }
    if (ch === "\\") {
      out += ch;
      i += 1;
      if (i >= line.length) break;
      if (/[a-zA-Z]/.test(line[i]!)) {
        while (i < line.length && /[a-zA-Z]/.test(line[i]!)) {
          out += line[i]!;
          i += 1;
        }
        i -= 1;
      } else if (line[i] === "*") {
        // TeX has its own `\*`, which prints nothing.
        out = `${out.slice(0, -1)}*`;
      } else {
        out += line[i]!;
      }
      continue;
    }
    if (
      ch === "#" ||
      ch === "$" ||
      ch === "&" ||
      ch === "_" ||
      ch === "^" ||
      ch === "~"
    ) {
      out += `\\${ch}`;
      continue;
    }
    out += ch;
  }
  return out;
}

// Stand-ins no note holds: Unicode keeps these code points for internal use.
const MATHS = "\uFDD0";
const BOLD = "\uFDD1";
const ITALIC = "\uFDD2";
const END = "\uFDD3";
const BULLET = "\uFDD4";
const NUMBER = "\uFDD5";
const STAND_INS = /[\uFDD0-\uFDD5]/g;

/** LaTeX refuses these inside `\[ \]`: they start display maths themselves. */
const OWN_DISPLAY =
  /^\s*\\begin\{((?:align(?:at)?|gather|equation)\*?)\}(?:(?!\\begin\{\1\})[\s\S])*\\end\{\1\}\s*$/;

/**
 * Rebuild a compilable fragment: wrap bare math, keep `\( \)` / `\[ \]`,
 * turn `#` headings into sections and stars into `\textbf{}` / `\emph{}`,
 * escape leftover specials in prose.
 */
export function noteToOverleafBody(raw: string): string {
  const note = raw.replace(STAND_INS, "");
  const maths: string[] = [];
  const swaps: Array<{ from: number; to: number; text: string }> = [];
  for (const seg of parseNote(note)) {
    if (seg.type !== "math") continue;
    const own = seg.display && OWN_DISPLAY.test(seg.content);
    maths.push(own ? seg.content.trim() : seg.display ? `\\[${seg.content}\\]` : `\\(${seg.content}\\)`);
    swaps.push({ from: seg.from, to: seg.to, text: MATHS });
  }
  for (const { kind, from, bodyFrom, bodyTo, to, tex } of emphasisIn(note)) {
    if (tex) continue;
    swaps.push({ from, to: bodyFrom, text: kind === "strong" ? BOLD : ITALIC });
    swaps.push({ from: bodyTo, to, text: END });
  }
  const numbers: number[] = [];
  for (const [from, { marker, number }] of listItemsIn(note)) {
    if (number !== null) numbers.push(number);
    const text = number === null ? BULLET : NUMBER;
    swaps.push({ from, to: from + marker.length, text });
  }
  let text = "";
  let at = 0;
  for (const swap of swaps.sort((a, b) => a.from - b.from)) {
    text += note.slice(at, swap.from) + swap.text;
    at = swap.to;
  }
  // Whole lines at once, so a heading keeps the maths and bold words in it.
  let used = 0;
  const lines = asTexLists(escapeOverleafText(text + note.slice(at)), numbers);
  return lines.replace(STAND_INS, (mark) => {
    if (mark === MATHS) return maths[used++]!;
    return mark === BOLD ? "\\textbf{" : mark === ITALIC ? "\\emph{" : "}";
  });
}

/** Lines that start with a list stand-in, as `itemize` and `enumerate`. */
function asTexLists(text: string, numbers: number[]): string {
  if (!/[\uFDD4\uFDD5]/.test(text)) return text;
  const out: string[] = [];
  let open = "";
  let used = 0;
  const close = () => {
    if (open) out.push(`\\end{${open}}`);
    open = "";
  };
  for (const line of text.split("\n")) {
    const kind = line[0] === BULLET ? "itemize" : line[0] === NUMBER ? "enumerate" : "";
    if (!kind) {
      if (!/^ {2,}\S/.test(line)) close();
      out.push(line);
      continue;
    }
    if (open !== kind) {
      close();
      open = kind;
      out.push(`\\begin{${kind}}`);
      const first = kind === "enumerate" ? numbers[used]! : 1;
      if (first !== 1) out.push(`\\setcounter{enumi}{${first - 1}}`);
    }
    if (kind === "enumerate") used += 1;
    // `\item [a]` would take the bracket for a label.
    out.push(`\\item ${line.slice(1).replace(/^\[/, "{[}")}`);
  }
  close();
  return out.join("\n");
}

/** Works whether or not LaTeX, or a package, already has a command of that name. */
function preambleLine(macro: Macro): string {
  const line = definitionOf(macro);
  return isBuiltInCommand(macro.name)
    ? `\\providecommand{\\${macro.name}}{}${line.replace("\\newcommand", "\\renewcommand")}`
    : line;
}

/** Minimal article wrapper so Overleaf / pdfLaTeX can compile a fragment. */
export function wrapAsOverleafDocument(note: string, macros = sharedMacros()): string {
  const used = macrosUsed(equationsOf(note), macros).map(preambleLine);
  const raw = sketchesToTex(used.length > 0 ? withoutMacroBlock(note) : note).replace(/\s+$/, "\n");
  if (HAS_DOCUMENT_ENV.test(raw)) {
    if (used.length > 0) {
      return raw.replace(HAS_DOCUMENT_ENV, (begin) => `${used.join("\n")}\n${begin}`);
    }
    return raw.endsWith("\n") ? raw : `${raw}\n`;
  }
  const body = noteToOverleafBody(raw).replace(/\s+$/, "");
  return [
    "\\documentclass{article}",
    "\\usepackage[T1]{fontenc}",
    "\\usepackage{amsmath,amssymb}",
    ...used,
    "\\begin{document}",
    body,
    "\\end{document}",
    "",
  ].join("\n");
}

/** The note with shared macros written out, since other apps don't know them. */
function withMacrosWrittenOut(note: string, macros: MacroSet): string {
  if (macros.size === 0) return note;
  let out = "";
  let cursor = 0;
  for (const seg of parseNote(note)) {
    if (seg.type !== "math" || macrosUsed([seg.content], macros).length === 0) continue;
    const own = namesDefinedIn(seg.content);
    const known = new Map([...macros].filter(([name]) => !own.has(name)));
    const tex = expandMacros(seg.content, known);
    if (tex === null) continue;
    out += note.slice(cursor, seg.from) + (seg.display ? `\\[${tex}\\]` : `\\(${tex}\\)`);
    cursor = seg.to;
  }
  return withoutMacroBlock(out + note.slice(cursor));
}

/** Obsidian / GitHub / Jupyter: `$` / `$$` instead of `\\(` / `\\[`. */
export function toMarkdownMathFile(
  note: string,
  macros = sharedMacros(),
  sketches = readSketch,
): string {
  const converted = sketchesToMarkdown(
    vimtexToMarkdownDollars(commandsToStars(withMacrosWrittenOut(note, macros))),
    sketches,
  );
  return converted.endsWith("\n") ? converted : `${converted}\n`;
}

/** Download a compilable `.tex` (Overleaf handoff). */
export function exportAsTex(note: string, basename = "vimtex-note"): void {
  triggerDownload(
    wrapAsOverleafDocument(note),
    `${basename}.tex`,
    "application/x-tex;charset=utf-8",
  );
}

/** Download Markdown with `$` / `$$` math for other apps. */
export function exportAsMd(note: string, basename = "vimtex-note"): void {
  triggerDownload(
    toMarkdownMathFile(note),
    `${basename}.md`,
    "text/markdown;charset=utf-8",
  );
}

/** The browser's async clipboard takes no types of our own; a copy event does. */
function copyWithSketches(note: string, clip: string): boolean {
  let done = false;
  const fill = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData.setData("text/plain", note);
    event.clipboardData.setData(SKETCH_MIME, clip);
    done = true;
  };
  // Browsers only copy when something is selected.
  const area = document.createElement("textarea");
  area.value = "x";
  area.style.cssText = "position:fixed;opacity:0";
  const focused = document.activeElement;
  // Inside an open dialog, which would pull the focus back from elsewhere.
  (focused?.closest("[role=dialog],[role=menu]") ?? document.body).append(area);
  window.addEventListener("copy", fill, true);
  try {
    area.focus({ preventScroll: true });
    area.select();
    return document.execCommand("copy") && done;
  } catch {
    return false;
  } finally {
    window.removeEventListener("copy", fill, true);
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    area.remove();
  }
}

/** Lossless copy of the live VimTex buffer, with the strokes of its sketches. */
export async function copyVimtexSource(note: string): Promise<boolean> {
  const clip = sketchClipFor(note, readSketch);
  if (clip && copyWithSketches(note, clip)) return true;
  try {
    await navigator.clipboard.writeText(note);
    return true;
  } catch {
    return false;
  }
}

function ensurePrintRoot(): HTMLElement {
  const existing = document.getElementById(PRINT_ROOT_ID);
  if (existing) return existing;
  const el = document.createElement("div");
  el.id = PRINT_ROOT_ID;
  el.className = "vt-print-root latex-preview";
  el.setAttribute("aria-hidden", "true");
  document.body.appendChild(el);
  return el;
}

/**
 * Print the rendered note (browser “Save as PDF”).
 * Uses on-page KaTeX so fonts match the preview.
 */
export function exportAsPdf(note: string): void {
  const root = ensurePrintRoot();
  root.innerHTML = renderNoteToHtml(note);
  const prevTitle = document.title;
  const derived = deriveDocumentTitle(note);
  document.title = derived === "Untitled" ? "vimtex-note" : derived;
  const restore = () => {
    document.title = prevTitle;
    window.removeEventListener("afterprint", restore);
  };
  window.addEventListener("afterprint", restore);
  window.print();
}
