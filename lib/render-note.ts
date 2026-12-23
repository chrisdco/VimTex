import katex from "katex";
import { macrosUsed, namesDefinedIn, type Macro, type MacroSet } from "./macros.ts";
import {
  budgetedMacros,
  definesMacros,
  hasMacroTime,
  MAX_EQUATION_CHARS,
  spendMacroTime,
  TOO_LONG,
  type Expansion,
} from "./math-limits.ts";
import { sharedMacros } from "./shared-macros.ts";

export type NoteSegment =
  | { type: "text"; content: string; from: number; to: number }
  | {
      type: "math";
      content: string;
      display: boolean;
      from: number;
      to: number;
      bodyFrom: number;
      bodyTo: number;
    };

/** Explicit TeX delimiters only — no `$` / `$$`. */
const DELIMITERS: Array<{
  open: string;
  close: string;
  display: boolean;
}> = [
  { open: "\\[", close: "\\]", display: true },
  { open: "\\(", close: "\\)", display: false },
];

/**
 * Document / outline macros — must stay prose, not KaTeX auto-math.
 * Otherwise `\section` / `\todo` light up the Studio diagnostics strip.
 */
const NON_MATH_TEX_COMMANDS = new Set([
  "part",
  "chapter",
  "section",
  "subsection",
  "subsubsection",
  "paragraph",
  "subparagraph",
  "todo",
  "title",
  "author",
  "date",
  "maketitle",
  "documentclass",
  "usepackage",
  "label",
  "ref",
  "eqref",
  "cite",
  "citep",
  "bibliography",
  "bibliographystyle",
  "tableofcontents",
  "newpage",
  "clearpage",
  "pagebreak",
  "item",
]);

function looksLikeTexCommandAt(text: string, index: number): boolean {
  if (text[index] !== "\\") return false;
  const next = text[index + 1];
  return next !== undefined && /[a-zA-Z]/.test(next);
}

function readTexCommandName(text: string, backslashIndex: number): string {
  let i = backslashIndex + 1;
  while (i < text.length && /[a-zA-Z]/.test(text[i]!)) i += 1;
  return text.slice(backslashIndex + 1, i);
}

function isNonMathTexCommandAt(text: string, index: number): boolean {
  if (!looksLikeTexCommandAt(text, index)) return false;
  return NON_MATH_TEX_COMMANDS.has(
    readTexCommandName(text, index).toLowerCase(),
  );
}

/** End of a structural command + optional [opt]/{arg} suffixes (stays text). */
function endOfNonMathTexCommand(text: string, start: number): number {
  if (!isNonMathTexCommandAt(text, start)) return start;
  let i = start + 1;
  while (i < text.length && /[a-zA-Z]/.test(text[i]!)) i += 1;
  return consumeTeXSuffix(text, i);
}

function consumeNumber(text: string, from: number): number {
  let i = from;
  while (i < text.length && /[0-9]/.test(text[i]!)) i += 1;
  if (
    text[i] === "." &&
    i + 1 < text.length &&
    /[0-9]/.test(text[i + 1]!)
  ) {
    i += 1;
    while (i < text.length && /[0-9]/.test(text[i]!)) i += 1;
  }
  return i;
}

/** `2^5`, `3.14`, `2+3` — not bare integers like prose "chapter 42". */
function looksLikeBareMathAt(text: string, index: number): boolean {
  const ch = text[index];
  if (ch === undefined) return false;
  if (/[0-9]/.test(ch)) return true;
  if (/[a-zA-Z]/.test(ch)) {
    const next = text[index + 1];
    return next === "^" || next === "_" || next === "=";
  }
  return false;
}

function isValidBareMathSpan(text: string, start: number, end: number): boolean {
  const span = text.slice(start, end);
  if (/[a-zA-Z]/.test(text[start]!)) {
    const next = text[start + 1];
    return next === "^" || next === "_" || next === "=";
  }
  return /[\^_+\-*/=]/.test(span) || /\d\.\d/.test(span);
}

/**
 * Longest `{…}` / `[…]` group followed in auto-detected math. Without a limit,
 * a line of unclosed braces rescans to its end for each one.
 */
const MAX_GROUP_CHARS = 2_000;

function consumeBraced(text: string, from: number): number {
  if (text[from] !== "{") return from;
  let depth = 0;
  let i = from;
  const limit = Math.min(text.length, from + MAX_GROUP_CHARS);
  while (i < limit) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return from;
}

function consumeBracketed(text: string, from: number): number {
  if (text[from] !== "[") return from;
  let depth = 0;
  let i = from;
  const limit = Math.min(text.length, from + MAX_GROUP_CHARS);
  while (i < limit) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return from;
}

function consumeTeXSuffix(text: string, from: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === "[") {
      const next = consumeBracketed(text, i);
      if (next === i) break;
      i = next;
      continue;
    }
    if (text[i] === "{") {
      const next = consumeBraced(text, i);
      if (next === i) break;
      i = next;
      continue;
    }
    if (text[i] === "^" || text[i] === "_") {
      i += 1;
      if (text[i] === "{") {
        const next = consumeBraced(text, i);
        if (next === i) break;
        i = next;
        continue;
      }
      if (text[i] !== undefined) {
        i += 1;
        continue;
      }
      break;
    }
    break;
  }
  return i;
}

function continueMathChars(text: string, from: number): number {
  let i = from;
  while (i < text.length) {
    while (i < text.length && text[i] === " ") i += 1;
    if (i >= text.length) break;

    // Spacing commands: `\,` `\;` `\:` `\!`.
    if (text[i] === "\\" && /[,;:!]/.test(text[i + 1] ?? "")) {
      i += 2;
      continue;
    }

    // Differentials (dx, dt, …) continue a span; `do` and other words don't.
    if (/^d[p-z](?![a-zA-Z])/.test(text.slice(i, i + 3))) {
      i += 2;
      continue;
    }

    if (looksLikeTexCommandAt(text, i)) {
      if (isNonMathTexCommandAt(text, i)) break;
      i += 1;
      while (i < text.length && /[a-zA-Z]/.test(text[i]!)) i += 1;
      i = consumeTeXSuffix(text, i);
      continue;
    }

    if (/[0-9]/.test(text[i]!)) {
      i = consumeNumber(text, i);
      i = consumeTeXSuffix(text, i);
      continue;
    }

    if (/[0-9+\-*/=<>.,;:!|^_{}()[\]]/.test(text[i]!)) {
      if (text[i] === "{") {
        const next = consumeBraced(text, i);
        if (next === i) break;
        i = next;
        continue;
      }
      if (text[i] === "[") {
        const next = consumeBracketed(text, i);
        if (next === i) break;
        i = next;
        continue;
      }
      i += 1;
      continue;
    }

    // Single-letter variables (x, y) — not multi-letter English words.
    if (
      /[a-zA-Z]/.test(text[i]!) &&
      (i + 1 >= text.length || !/[a-zA-Z]/.test(text[i + 1]!))
    ) {
      i += 1;
      i = consumeTeXSuffix(text, i);
      continue;
    }

    break;
  }

  return i;
}

/**
 * Span from `start` at `\` through the TeX expression (command + args, then
 * math operators / further commands). Stops before adjacent English words.
 */
function endOfTeXSpan(text: string, start: number): number {
  if (!looksLikeTexCommandAt(text, start)) return start;

  let i = start + 1;
  while (i < text.length && /[a-zA-Z]/.test(text[i]!)) i += 1;
  i = consumeTeXSuffix(text, i);
  return continueMathChars(text, i);
}

/** Span for `2^5`, `x^2`, `2+3` without delimiters or a leading `\`. */
function endOfBareMathSpan(text: string, start: number): number {
  if (!looksLikeBareMathAt(text, start)) return start;

  let i = start;
  if (/[0-9]/.test(text[i]!)) {
    i = consumeNumber(text, i);
  } else {
    i += 1;
  }
  i = consumeTeXSuffix(text, i);
  i = continueMathChars(text, i);
  return i > start ? i : start;
}

function startsWithAt(text: string, index: number, token: string): boolean {
  return text.startsWith(token, index);
}

function findClosing(text: string, from: number, close: string): number {
  let i = from;
  while (i < text.length) {
    if (startsWithAt(text, i, close)) {
      return i;
    }
    // Skip a TeX escape only when it is not the closing delimiter itself.
    if (
      text[i] === "\\" &&
      i + 1 < text.length &&
      !startsWithAt(text, i, close)
    ) {
      i += 2;
      continue;
    }
    i += 1;
  }
  return -1;
}

/**
 * Walk explicit \( \) / \[ \] first, then auto-detect inline TeX command spans
 * within prose (not whole lines). Use \[ \] for display layout.
 */
export function parseNote(text: string): readonly NoteSegment[] {
  // Preview, diagnostics, equation scope and live widgets all ask about the
  // same text after one edit or caret move; parse it once.
  if (lastParse?.text !== text) {
    lastParse = { text, segments: parseNoteUncached(text) };
  }
  return lastParse.segments;
}

let lastParse: { text: string; segments: readonly NoteSegment[] } | null = null;

function parseNoteUncached(text: string): NoteSegment[] {
  const explicit = parseExplicitDelimiters(text);
  const segments: NoteSegment[] = [];

  for (const seg of explicit) {
    if (seg.type === "math") {
      segments.push(seg);
      continue;
    }
    segments.push(...autoMathLines(seg.content, seg.from));
  }

  return mergeAdjacentText(segments);
}

function parseExplicitDelimiters(text: string): NoteSegment[] {
  const segments: NoteSegment[] = [];
  // Once one opener has no closer, neither does any later one of its kind.
  const unclosed = new Set<string>();
  let i = 0;
  let textStart = 0;
  let escapedUntil = 0;

  while (i < text.length) {
    // Same rule as findCommentStart: what a comment holds is not math.
    if (text[i] === "\\" && i >= escapedUntil) escapedUntil = i + 2;
    else if (text[i] === "%" && i >= escapedUntil) {
      const lineEnd = text.indexOf("\n", i);
      i = lineEnd === -1 ? text.length : lineEnd;
      continue;
    }

    let matched: (typeof DELIMITERS)[number] | null = null;

    for (const delim of DELIMITERS) {
      if (startsWithAt(text, i, delim.open)) {
        matched = delim;
        break;
      }
    }

    if (!matched || unclosed.has(matched.open)) {
      i += 1;
      continue;
    }

    const bodyStart = i + matched.open.length;
    const closeAt = findClosing(text, bodyStart, matched.close);

    if (closeAt === -1) {
      unclosed.add(matched.open);
      i += 1;
      continue;
    }

    const body = text.slice(bodyStart, closeAt);

    // Leave instructional empty delimiters like \( \) / \[ \] as literal text.
    // Must check BEFORE emitting a text segment, or textStart stays stale and
    // the same region is emitted twice (corrupting the preview).
    if (body.trim().length === 0) {
      i += 1;
      continue;
    }

    if (i > textStart) {
      segments.push({
        type: "text",
        content: text.slice(textStart, i),
        from: textStart,
        to: i,
      });
    }

    const spanEnd = closeAt + matched.close.length;

    segments.push({
      type: "math",
      content: body,
      display: matched.display,
      from: i,
      to: spanEnd,
      bodyFrom: bodyStart,
      bodyTo: closeAt,
    });

    i = spanEnd;
    textStart = spanEnd;
    escapedUntil = spanEnd;
  }

  if (textStart < text.length) {
    segments.push({
      type: "text",
      content: text.slice(textStart),
      from: textStart,
      to: text.length,
    });
  }

  return segments;
}

/** `%` starts a line comment; comments are hidden from the rendered preview. */
function stripComment(line: string): string {
  const idx = findCommentStart(line);
  return idx === -1 ? line : line.slice(0, idx);
}

/** Index of the first unescaped `%`, or -1. `\%` is a literal percent sign. */
export function findCommentStart(line: string): number {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\") i += 1;
    else if (line[i] === "%") return i;
  }
  return -1;
}

/** Auto-detect TeX command spans inside text; whole lines are not promoted. */
function autoMathLines(content: string, baseOffset: number): NoteSegment[] {
  if (!content) return [];

  const segments: NoteSegment[] = [];
  const parts = content.split(/(\n)/);
  let offset = 0;

  for (const part of parts) {
    const absFrom = baseOffset + offset;
    offset += part.length;

    if (part === "\n") {
      segments.push({
        type: "text",
        content: "\n",
        from: absFrom,
        to: absFrom + 1,
      });
      continue;
    }

    const line = stripComment(part);
    if (line.length === 0) continue;

    segments.push(...parseInlineAutoMath(line, absFrom));
  }

  return segments;
}

/** Extract TeX command and bare math spans from a single line of prose + math. */
function parseInlineAutoMath(line: string, baseOffset: number): NoteSegment[] {
  const segments: NoteSegment[] = [];
  let i = 0;
  let textStart = 0;

  while (i < line.length) {
    if (isNonMathTexCommandAt(line, i)) {
      i = endOfNonMathTexCommand(line, i);
      continue;
    }

    const fromCommand = looksLikeTexCommandAt(line, i);
    const fromBare = !fromCommand && looksLikeBareMathAt(line, i);
    if (!fromCommand && !fromBare) {
      i += 1;
      continue;
    }

    let spanEnd = fromCommand
      ? endOfTeXSpan(line, i)
      : endOfBareMathSpan(line, i);
    // KaTeX drops trailing spaces, so leave them to the prose that follows.
    while (spanEnd > i && line[spanEnd - 1] === " ") spanEnd -= 1;
    if (spanEnd <= i) {
      i += 1;
      continue;
    }

    if (fromBare && !isValidBareMathSpan(line, i, spanEnd)) {
      // Nothing inside is math either, except a TeX command: skip to that.
      const command = line.indexOf("\\", i + 1);
      i = command === -1 ? spanEnd : Math.min(spanEnd, command);
      continue;
    }

    if (i > textStart) {
      segments.push({
        type: "text",
        content: line.slice(textStart, i),
        from: baseOffset + textStart,
        to: baseOffset + i,
      });
    }

    segments.push({
      type: "math",
      content: line.slice(i, spanEnd),
      display: false,
      from: baseOffset + i,
      to: baseOffset + spanEnd,
      bodyFrom: baseOffset + i,
      bodyTo: baseOffset + spanEnd,
    });

    i = spanEnd;
    textStart = spanEnd;
  }

  if (textStart < line.length) {
    segments.push({
      type: "text",
      content: line.slice(textStart),
      from: baseOffset + textStart,
      to: baseOffset + line.length,
    });
  }

  return segments;
}

function mergeAdjacentText(segments: NoteSegment[]): NoteSegment[] {
  const out: NoteSegment[] = [];
  for (const seg of segments) {
    const prev = out[out.length - 1];
    if (seg.type === "text" && prev?.type === "text" && prev.to === seg.from) {
      out[out.length - 1] = {
        type: "text",
        content: prev.content + seg.content,
        from: prev.from,
        to: seg.to,
      };
    } else {
      out.push(seg);
    }
  }
  return out;
}

type RenderedMath = { html: string; error?: string };

/** KaTeX output per equation, least recently used first. */
const mathCache = new Map<string, RenderedMath>();
const MATH_CACHE_MAX = 500;
/** The shared macros the cache was filled with. */
let cachedWith: MacroSet | null = null;

/** Above this many produced tokens, an equation's time counts against the page. */
const COSTLY_TOKENS = 300;

/** Definitions as KaTeX read them; equations share them, but not their budgets. */
const readMacros = new WeakMap<Macro, Expansion | null>();

function readMacro(macro: Macro): Expansion | null {
  let found = readMacros.get(macro);
  if (found === undefined) {
    const store: Record<string, unknown> = {};
    const params = "#1#2#3#4#5#6#7#8#9".slice(0, macro.args * 2);
    try {
      katex.renderToString(`\\gdef\\${macro.name}${params}{${macro.body}}`, {
        macros: store as Record<string, string>,
        strict: "ignore",
      });
    } catch {
      // Left out: the equation then says that the command is unknown.
    }
    found = (store[`\\${macro.name}`] as Expansion | undefined) ?? null;
    readMacros.set(macro, found);
  }
  return found;
}

/** The shared macros this equation needs. Its own definitions come first. */
function macrosFor(tex: string, set: MacroSet): Record<string, Expansion> | null {
  if (set.size === 0) return null;
  const needed: Record<string, Expansion> = {};
  const own = namesDefinedIn(tex);
  for (const macro of macrosUsed([tex], set)) {
    const read = own.has(macro.name) ? null : readMacro(macro);
    if (read) needed[`\\${macro.name}`] = read;
  }
  return Object.keys(needed).length > 0 ? needed : null;
}

/** Whether a command already means something without any shared macro. */
export function isBuiltInCommand(name: string): boolean {
  try {
    katex.renderToString(`\\newcommand{\\${name}}{}`, { strict: "ignore" });
    return false;
  } catch {
    return true;
  }
}

/** Draws with exactly these macros, whatever the page uses. Not cached. */
export function renderMathWith(tex: string, macros: MacroSet, displayMode = false): RenderedMath {
  return renderMathUncached(tex, displayMode, undefined, macrosFor(tex, macros));
}

/** Cached: an edit only pays KaTeX for the equation that changed. */
export function renderMathToHtml(
  tex: string,
  displayMode: boolean,
  opts?: { displaystyle?: boolean },
): RenderedMath {
  const shared = sharedMacros();
  if (shared !== cachedWith) {
    mathCache.clear();
    cachedWith = shared;
  }
  const key = `${displayMode ? "d" : opts?.displaystyle ? "s" : "i"}${tex}`;
  const hit = mathCache.get(key);
  if (hit) {
    mathCache.delete(key);
    mathCache.set(key, hit);
    return hit;
  }
  const defines = definesMacros(tex);
  const known = macrosFor(tex, shared);
  if ((defines || known) && !hasMacroTime()) {
    // Not cached, so it can still render on a later edit.
    return {
      html: `<span class="math-error">${escapeHtml(tex)}</span>`,
      error: defines
        ? "Too many equations here define their own macros"
        : "Too many equations here use large macros",
    };
  }
  let tokens = 0;
  const started = defines || known ? performance.now() : 0;
  const rendered = renderMathUncached(tex, displayMode, opts, known, (count) => {
    tokens += count;
  });
  // Everyday use of a shared macro costs next to nothing, so it doesn't count.
  if (defines || tokens > COSTLY_TOKENS) spendMacroTime(performance.now() - started);
  mathCache.set(key, rendered);
  if (mathCache.size > MATH_CACHE_MAX) {
    mathCache.delete(mathCache.keys().next().value!);
  }
  return rendered;
}

function renderMathUncached(
  tex: string,
  displayMode: boolean,
  opts?: { displaystyle?: boolean },
  known?: Record<string, Expansion> | null,
  onSpend?: (count: number) => void,
): RenderedMath {
  try {
    const trimmed = tex.trim();
    if (trimmed.length > MAX_EQUATION_CHARS) throw new Error(TOO_LONG);
    const source =
      opts?.displaystyle && !displayMode
        ? `\\displaystyle ${trimmed}`
        : trimmed;
    return {
      html: katex.renderToString(source, {
        displayMode,
        throwOnError: true,
        strict: "ignore",
        trust: false,
        macros: budgetedMacros(known ?? {}, onSpend),
      }),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid math";
    return {
      html: `<span class="math-error">${escapeHtml(tex || message)}</span>`,
      error: message,
    };
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Prose: escaped specials (`\%`, `\&`, …) show as the character they stand for. */
function escapeText(value: string): string {
  return escapeHtml(value.replace(/\\([%#&$_{}])/g, "$1")).replace(
    /\n/g,
    "<br />",
  );
}

const SECTION_TAG: Record<string, string> = {
  part: "h1",
  chapter: "h1",
  section: "h1",
  subsection: "h2",
  subsubsection: "h3",
};

/** `# Heading` or `\section{Heading}` on its own line, as heading HTML. */
function headingHtml(line: string): string | null {
  const atx = line.match(/^(#{1,6})\s+(.+)$/);
  if (atx) {
    const tag = `h${Math.min(atx[1]!.length, 4)}`;
    return `<${tag}>${atx[2]}</${tag}>`;
  }
  const tex = line.match(
    /^\\(part|chapter|section|subsection|subsubsection)\*?\{(.+)\}\s*$/,
  );
  if (tex) {
    const tag = SECTION_TAG[tex[1]!]!;
    return `<${tag}>${tex[2]}</${tag}>`;
  }
  return null;
}

/** Full-document HTML (PDF export, tests). */
export function renderNoteToHtml(text: string): string {
  return renderNoteBlocks(text).join("");
}

/**
 * Preview HTML as top-level blocks, one element per entry, so the preview can
 * patch only what changed.
 * Never nests block <div> math inside <p> (browsers "fix" that and scramble content).
 */
export function renderNoteBlocks(text: string): string[] {
  const segments = parseNote(text);
  if (segments.length === 0) {
    return [`<p class="preview-empty"></p>`];
  }

  const blocks: string[] = [];
  let inline = "";

  const flushInline = () => {
    if (!inline) return;
    let para: string[] = [];
    const flushPara = () => {
      if (para.length > 0) blocks.push(`<p>${para.join("<br />")}</p>`);
      para = [];
    };
    for (const line of inline.split("<br />")) {
      if (!line) {
        flushPara();
        continue;
      }
      const heading = headingHtml(line);
      if (heading) {
        flushPara();
        blocks.push(heading);
      } else {
        para.push(line);
      }
    }
    flushPara();
    inline = "";
  };

  for (const seg of segments) {
    if (seg.type === "text") {
      inline += escapeText(seg.content);
      continue;
    }
    const { html } = renderMathToHtml(seg.content, seg.display);
    const texAttr = ` data-tex="${escapeHtml(seg.content.trim())}"`;
    if (seg.display) {
      flushInline();
      blocks.push(
        `<div class="katex-display-wrap vt-tex-src"${texAttr}>${html}</div>`,
      );
    } else {
      inline += `<span class="vt-tex-src"${texAttr}>${html}</span>`;
    }
  }
  flushInline();

  return blocks.length > 0 ? blocks : [`<p class="preview-empty"></p>`];
}

/** Math spans whose range contains the cursor (Realtime raw-source editing). */
export function findMathAtCursor(
  text: string,
  cursor: number,
): NoteSegment | null {
  for (const seg of parseNote(text)) {
    if (seg.type === "math" && cursor >= seg.from && cursor <= seg.to) {
      return seg;
    }
  }
  return null;
}

export type EquationScope = {
  /** Inclusive start of the full math span (delimiters included). */
  from: number;
  /** Exclusive end of the full math span. */
  to: number;
  /** Full span text including delimiters when explicit. */
  text: string;
  /** Math body only (no delimiters). */
  body: string;
  display: boolean;
};

function asEquationScope(
  note: string,
  seg: Extract<NoteSegment, { type: "math" }>,
): EquationScope {
  return {
    from: seg.from,
    to: seg.to,
    text: note.slice(seg.from, seg.to),
    body: seg.content,
    display: seg.display,
  };
}

/**
 * Resolve the math region for equation-scoped AI (#83).
 * - Collapsed caret inside math → that span
 * - Selection fully inside one math → that span
 * - Selection intersects exactly one math → that span
 * - Otherwise null
 */
export function findEquationScope(
  note: string,
  from: number,
  to: number,
): EquationScope | null {
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  const math = parseNote(note).filter(
    (seg): seg is Extract<NoteSegment, { type: "math" }> => seg.type === "math",
  );
  if (math.length === 0) return null;

  if (start === end) {
    const hit = math.find((seg) => start >= seg.from && start <= seg.to);
    return hit ? asEquationScope(note, hit) : null;
  }

  const containing = math
    .filter((seg) => start >= seg.from && end <= seg.to)
    .sort((a, b) => a.to - a.from - (b.to - b.from));
  if (containing[0]) return asEquationScope(note, containing[0]);

  const intersecting = math.filter((seg) => start < seg.to && end > seg.from);
  if (intersecting.length === 1) return asEquationScope(note, intersecting[0]!);
  return null;
}

/** Instruction for Studio equation rewrite (Confirm / @@@PATCH). */
export const EQUATION_REWRITE_INSTRUCTION =
  "Rewrite only the primary selection (the equation under the caret). Keep the same delimiters and surrounding note text. Prefer a single @@@PATCH FIND/THEN hunk that replaces just that equation. Do not rewrite prose or other equations.";

export type MathDiagnostic = {
  message: string;
  line: number;
  column: number;
  /** Absolute offsets into the note (math body). */
  from: number;
  to: number;
};

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text[i] === "\n") {
      line += 1;
      lastNewline = i;
    }
  }
  return { line, column: offset - lastNewline };
}

/** KaTeX parse errors for every math span, with 1-based line/column. */
export function renderNoteDiagnostics(text: string): MathDiagnostic[] {
  const diagnostics: MathDiagnostic[] = [];
  for (const seg of parseNote(text)) {
    if (seg.type !== "math") continue;
    const { error } = renderMathToHtml(seg.content, seg.display);
    if (!error) continue;
    const { line, column } = offsetToLineCol(text, seg.bodyFrom);
    diagnostics.push({
      message: error,
      line,
      column,
      from: seg.bodyFrom,
      to: seg.bodyTo,
    });
  }
  return diagnostics;
}

/** The maths of a note, without delimiters. */
export function equationsOf(text: string): string[] {
  return parseNote(text).flatMap((seg) => (seg.type === "math" ? [seg.content] : []));
}
