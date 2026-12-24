import { sketchBlockHtml, sketchIdOf } from "./sketch.ts";
import { canEditSketches, readSketch } from "./sketch-store.ts";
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
import { dollarSpanAt, endOfCode } from "./dollar-math.ts";
import { sharedMacros } from "./shared-macros.ts";
import { emphasisCommandAt, findEmphasis, type Emphasis } from "./emphasis.ts";
import { findListItems, listMarkerOf, type ListItem } from "./note-lists.ts";
import { draftsOf } from "./tex-draft.ts";
import { plainMathError } from "./tex-errors.ts";
import { consumeBraced, consumeBracketed, consumeTeXSuffix } from "./tex-groups.ts";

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
      /** Still being written: it has an opener and no closer (parseDraft only). */
      open?: true;
      /** Written as `$x$` or `$$x$$`. */
      dollar?: true;
    };

/** The note's own delimiters. For `$` / `$$`, see dollar-math.ts. */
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
      if (isNonMathTexCommandAt(text, i) || emphasisCommandAt(text, i)) break;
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

/**
 * The closer for an opener, -1 when the note has none, or -2 when another
 * equation starts first. Without that, opening an equation above others would
 * swallow the text down to the next closer until its own is typed.
 */
function findClosing(text: string, from: number, close: string): number {
  const display = close === "\\]";
  let i = from;
  while (i < text.length) {
    if (startsWithAt(text, i, close)) {
      return i;
    }
    if (startsWithAt(text, i, "\\[")) return -2;
    if (!display) {
      if (startsWithAt(text, i, "\\(")) return -2;
      if (text[i] === "\n" && /^\n[ \t]*\n/.test(text.slice(i, i + 80))) return -2;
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
 * Walk explicit \( \) / \[ \] and $ $ / $$ $$ first, then auto-detect inline TeX command spans
 * within prose (not whole lines). Use \[ \] for display layout.
 */
export function parseNote(text: string): readonly NoteSegment[] {
  return parseCached(text, 0).segments;
}

/**
 * The same, for the screens someone writes in: an equation without its closer
 * yet is one segment marked `open`, up to where prose starts again.
 */
export function parseDraft(text: string): readonly NoteSegment[] {
  return parseCached(text, 1).segments;
}

/** The note's bold and italic words, as parseNote reads them, in order. */
export function emphasisIn(text: string): readonly Emphasis[] {
  return parseCached(text, 0).emphasis;
}

/** The note's list items, by the offset their line starts at. */
export function listItemsIn(text: string): ReadonlyMap<number, ListItem> {
  return parseCached(text, 0).items;
}

/** The same beside parseDraft. */
export function draftEmphasisIn(text: string): readonly Emphasis[] {
  return parseCached(text, 1).emphasis;
}

// Preview, diagnostics, equation scope and live widgets all ask about the
// same text after one edit or caret move; parse it once.
type Parsed = {
  text: string;
  segments: readonly NoteSegment[];
  emphasis: readonly Emphasis[];
  items: ReadonlyMap<number, ListItem>;
};
const lastParse: Array<Parsed | null> = [null, null];

/** Only parseDraft gives these: no closer yet, or nothing between the two. */
function isUnfinished(seg: NoteSegment): boolean {
  return seg.type === "math" && (seg.open === true || seg.content.trim() === "");
}

function parseCached(text: string, kind: 0 | 1): Parsed {
  const last = lastParse[kind];
  if (last?.text === text) return last;
  const draft = lastParse[1];
  // With nothing unfinished in it, a draft reads the same as the note.
  const parsed =
    kind === 0 && draft?.text === text && !draft.segments.some(isUnfinished)
      ? draft
      : { text, ...parseNoteUncached(text, kind === 1) };
  lastParse[kind] = parsed;
  return parsed;
}

/** Two plain words in a row, or inline maths: a sentence, not an equation. */
const PROSE = /\\\(|(?<![\\a-zA-Z{])[a-zA-Z]{2,}[,.;:]?\s+[a-zA-Z]{2,}/;
const TEXT_GROUP = /\\(?:text[a-z]*|mbox|operatorname)\*?\{[^{}]*(?:\}|$)/g;

/** Where an equation with no closer stops: before the next line of prose. */
function endOfOpenMath(text: string, from: number, display: boolean): number {
  if (!display) {
    const lineEnd = text.indexOf("\n", from);
    const line = text.slice(from, lineEnd === -1 ? text.length : lineEnd);
    let depth = 0;
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === "\\") {
        if (line[i + 1] === "[" || line[i + 1] === "(") return from + i;
        i += 1;
        while (/[a-zA-Z]/.test(line[i + 1] ?? "")) i += 1;
      } else if (line[i] === "{") depth += 1;
      else if (line[i] === "}") depth -= 1;
      else if (depth <= 0 && /^[\s,.;:]+[a-zA-Z]{2}/.test(line.slice(i, i + 12))) {
        return from + i;
      }
    }
    return from + line.length;
  }
  let at = from;
  while (at < text.length) {
    const newline = text.indexOf("\n", at);
    const end = newline === -1 ? text.length : newline;
    const line = text.slice(at, end);
    const written = text.slice(from, at).trim().length > 0;
    if (
      (written && line.trim().length === 0) ||
      /^#{1,6}\s/.test(line) ||
      startsWithAt(line.trimStart(), 0, "\\[") ||
      PROSE.test(line.replace(TEXT_GROUP, "")) ||
      (at > from && isNonMathTexCommandAt(line.trimStart(), 0))
    ) {
      return Math.max(from, at - 1);
    }
    at = end + 1;
  }
  return text.length;
}

function parseNoteUncached(text: string, drafts: boolean): Omit<Parsed, "text"> {
  const { segments: explicit, code } = parseExplicitDelimiters(text, drafts);
  const equations = explicit.filter((seg) => seg.type === "math");
  const emphasis = findEmphasis(text, equations, code);
  const skip = [...equations, ...code].sort((a, b) => a.from - b.from);
  // Undelimited maths ends where bold or italic starts or ends: `**x = 2**`.
  const stops: Stops = {
    at: emphasis
      .flatMap(({ from, bodyTo }) => [from, bodyTo])
      .sort((a, b) => a - b),
    next: 0,
  };
  const segments: NoteSegment[] = [];

  for (const seg of explicit) {
    if (seg.type === "math") {
      segments.push(seg);
      continue;
    }
    segments.push(...autoMathLines(seg.content, seg.from, stops, startsLine(text, seg.from)));
  }

  return { segments: mergeAdjacentText(segments), emphasis, items: findListItems(text, skip) };
}

const MATHS_ENV =
  /\\begin\{((?:align(?:ed|at|edat)?|gather(?:ed)?|equation|split|cases|array|[bBpvV]?(?:small)?matrix)\*?)\}/y;

/** Where each \begin{name} is closed, nested ones included. One pass per name. */
function pairEnvs(text: string, name: string): Map<number, number> {
  const ends = new Map<number, number>();
  const open: number[] = [];
  const mark = new RegExp(`\\\\(begin|end)\\{${name.replace("*", "\\*")}\\}`, "g");
  for (const m of text.matchAll(mark)) {
    if (m[1] === "begin") open.push(m.index);
    else {
      const from = open.pop();
      if (from !== undefined) ends.set(from, m.index + m[0].length);
    }
  }
  return ends;
}

/** Every character parseExplicitDelimiters does something about. */
const DELIMITER_MARK = /[\\%$`]/g;

function parseExplicitDelimiters(
  text: string,
  drafts: boolean,
): { segments: NoteSegment[]; code: Array<{ from: number; to: number }> } {
  const segments: NoteSegment[] = [];
  const code: Array<{ from: number; to: number }> = [];
  // Once one opener has no closer, neither does any later one of its kind.
  const unclosed = new Set<string>();
  const envs = new Map<string, Map<number, number>>();
  /** A whole equation environment alone on its line: where it ends, or -1. */
  const endOfMathsEnv = (at: number): number => {
    MATHS_ENV.lastIndex = at;
    const name = MATHS_ENV.exec(text)?.[1];
    if (!name) return -1;
    let lineStart = at;
    while (text[lineStart - 1] === " " || text[lineStart - 1] === "\t") lineStart -= 1;
    if (!startsLine(text, lineStart)) return -1;
    if (!envs.has(name)) envs.set(name, pairEnvs(text, name));
    return envs.get(name)!.get(at) ?? -1;
  };
  let i = 0;
  let textStart = 0;
  let escapedUntil = 0;
  /** Code, or a command's own argument: dollars there are not the note's. */
  let noDollarsUntil = 0;

  const emit = (seg: Extract<NoteSegment, { type: "math" }>) => {
    if (seg.from > textStart) {
      segments.push({
        type: "text",
        content: text.slice(textStart, seg.from),
        from: textStart,
        to: seg.from,
      });
    }
    segments.push(seg);
    i = seg.to;
    textStart = seg.to;
    escapedUntil = seg.to;
  };

  while (i < text.length) {
    DELIMITER_MARK.lastIndex = i;
    const mark = DELIMITER_MARK.exec(text);
    if (!mark) break;
    i = mark.index;
    // Same rule as findCommentStart: what a comment holds is not math.
    const escaped = i < escapedUntil;
    if (text[i] === "\\" && !escaped) {
      // Inside code or a command's argument it belongs to that instead.
      const envEnd = i >= noDollarsUntil ? endOfMathsEnv(i) : -1;
      if (envEnd !== -1) {
        emit({
          type: "math",
          content: text.slice(i, envEnd),
          display: true,
          from: i,
          to: envEnd,
          bodyFrom: i,
          bodyTo: envEnd,
        });
        continue;
      }
      escapedUntil = i + 2;
      if (
        i >= noDollarsUntil &&
        looksLikeTexCommandAt(text, i) &&
        !isNonMathTexCommandAt(text, i) &&
        !emphasisCommandAt(text, i)
      ) {
        const name = readTexCommandName(text, i);
        noDollarsUntil = consumeTeXSuffix(text, i + 1 + name.length);
      }
    } else if (text[i] === "%" && i >= escapedUntil) {
      const lineEnd = text.indexOf("\n", i);
      i = lineEnd === -1 ? text.length : lineEnd;
      continue;
    }

    if ((text[i] === "$" || text[i] === "`") && !escaped && i >= noDollarsUntil) {
      const mark = text[i];
      const span = mark === "$" ? dollarSpanAt(text, i, drafts) : null;
      if (span) {
        const { display, bodyFrom, bodyTo, to, open } = span;
        emit({
          type: "math",
          content: text.slice(bodyFrom, bodyTo),
          display,
          from: i,
          to,
          bodyFrom,
          bodyTo,
          ...(open ? { open } : {}),
          dollar: true,
        });
        continue;
      }
      if (mark === "`") {
        noDollarsUntil = endOfCode(text, i);
        if (noDollarsUntil > i) code.push({ from: i, to: noDollarsUntil });
      }
      while (text[i] === mark) i += 1;
      continue;
    }

    let matched: (typeof DELIMITERS)[number] | null = null;

    for (const delim of DELIMITERS) {
      if (startsWithAt(text, i, delim.open)) {
        matched = delim;
        break;
      }
    }

    if (!matched || (!drafts && unclosed.has(matched.open))) {
      i += 1;
      continue;
    }

    const bodyStart = i + matched.open.length;
    const found = unclosed.has(matched.open)
      ? -1
      : findClosing(text, bodyStart, matched.close);
    if (found === -1) unclosed.add(matched.open);
    if (found < 0 && !drafts) {
      i += 1;
      continue;
    }

    const open = found < 0;
    const closeAt = open
      ? endOfOpenMath(text, bodyStart, matched.display)
      : found;
    const body = text.slice(bodyStart, closeAt);

    // Leave instructional empty delimiters like \( \) / \[ \] as literal text.
    // Must check BEFORE emitting a text segment, or textStart stays stale and
    // the same region is emitted twice (corrupting the preview).
    // In a draft, \[ alone on its line is an equation about to be written.
    const starting =
      drafts &&
      matched.display &&
      /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", i - 1) + 1, i)) &&
      /^[ \t]*(?:\n|$)/.test(text.slice(bodyStart, bodyStart + 80));
    if (body.trim().length === 0 && !starting) {
      i += 1;
      continue;
    }

    const spanEnd = open ? closeAt : closeAt + matched.close.length;

    emit({
      type: "math",
      content: body,
      display: matched.display,
      from: i,
      to: spanEnd,
      bodyFrom: bodyStart,
      bodyTo: closeAt,
      ...(open ? { open: true as const } : {}),
    });
  }

  if (textStart < text.length) {
    segments.push({
      type: "text",
      content: text.slice(textStart),
      from: textStart,
      to: text.length,
    });
  }

  return { segments, code };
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

function startsLine(text: string, at: number): boolean {
  return at === 0 || text[at - 1] === "\n";
}

/** Auto-detect TeX command spans inside text; whole lines are not promoted. */
function autoMathLines(
  content: string,
  baseOffset: number,
  stops: Stops,
  newLine: boolean,
): NoteSegment[] {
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

    // `1. x = 2`: the number is not part of the equation.
    const marker = newLine || absFrom > baseOffset ? listMarkerOf(line) : "";
    if (marker) {
      const to = absFrom + marker.length;
      segments.push({ type: "text", content: marker, from: absFrom, to });
    }
    const words = line.slice(marker.length);
    segments.push(...parseInlineAutoMath(words, absFrom + marker.length, stops));
  }

  return segments;
}

/** Places in the note, and how far a walk from start to end has come. */
type Stops = { at: number[]; next: number };

function nextStop(stops: Stops, from: number): number {
  while (stops.next < stops.at.length && stops.at[stops.next]! < from) {
    stops.next += 1;
  }
  return stops.at[stops.next] ?? Infinity;
}

const PRICE = /\d[\d,]*(?:\.\d+)?(?:[-–]\d[\d,]*(?:\.\d+)?)?(?![\d^_=*+\\{a-zA-Z])/y;

/** Where a command or bare maths can start; see looksLikeBareMathAt. */
const MATHS_START = /[\\0-9]|[a-zA-Z](?=[\^_=])/g;

/** Extract TeX command and bare math spans from a single line of prose + math. */
function parseInlineAutoMath(
  line: string,
  baseOffset: number,
  stops: Stops,
): NoteSegment[] {
  const segments: NoteSegment[] = [];
  let i = 0;
  let textStart = 0;

  while (i < line.length) {
    MATHS_START.lastIndex = i;
    const start = MATHS_START.exec(line);
    if (!start) break;
    i = start.index;
    if (isNonMathTexCommandAt(line, i)) {
      i = endOfNonMathTexCommand(line, i);
      continue;
    }
    // Only the command itself: what is in its braces is prose like the rest.
    const emphasis = emphasisCommandAt(line, i);
    if (emphasis) {
      i += emphasis.length;
      continue;
    }

    // `$5-$10` and `$3.50` are prices, not sums.
    if (line[i - 1] === "$" && /[0-9]/.test(line[i]!)) {
      PRICE.lastIndex = i;
      if (PRICE.test(line)) {
        i = PRICE.lastIndex;
        continue;
      }
    }

    const fromCommand = looksLikeTexCommandAt(line, i);
    const fromBare = !fromCommand && looksLikeBareMathAt(line, i);
    if (!fromCommand && !fromBare) {
      i += 1;
      continue;
    }

    const stop = nextStop(stops, baseOffset + i) - baseOffset;
    const upTo = stop < line.length ? line.slice(0, stop) : line;
    let spanEnd = fromCommand
      ? endOfTeXSpan(upTo, i)
      : endOfBareMathSpan(upTo, i);
    // KaTeX drops trailing spaces, so leave them to the prose that follows.
    while (spanEnd > i && line[spanEnd - 1] === " ") spanEnd -= 1;
    if (spanEnd <= i) {
      i += 1;
      continue;
    }

    if (fromBare && !isValidBareMathSpan(upTo, i, spanEnd)) {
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
// More than a term of notes holds: below that, every edit would redraw them all.
const MATH_CACHE_MAX = 2_000;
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
  return escapeHtml(value.replace(/\\([%#&$_{}*])/g, "$1"));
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

/** The marks around bold and italic words, in order, with their HTML tags. */
function tagsOf(emphasis: readonly Emphasis[]) {
  return emphasis
    .flatMap(({ kind, from, bodyFrom, bodyTo, to }) => [
      { from, to: bodyFrom, tag: `<${kind}>` },
      { from: bodyTo, to, tag: `</${kind}>` },
    ])
    .sort((a, b) => a.from - b.from);
}

/** Full-document HTML (PDF export, tests). */
export function renderNoteToHtml(text: string): string {
  return renderParts(parseCached(text, 0))
    .map((part) => part.html)
    .join("");
}

/** One top-level preview element and the source it shows. */
export type NotePart = {
  html: string;
  from: number;
  to: number;
  /** Short stand-in for `html`: equal keys mean equal markup. */
  key: string;
};

/**
 * What an equation that does not parse shows instead of its source. Return
 * null to show the source, as for an equation nobody is working on.
 */
export type HoldEquation = (
  seg: Extract<NoteSegment, { type: "math" }>,
) => string | null;

/** Render unfinished TeX as far as it goes; null when no guess parses. */
export function renderTexDraft(
  tex: string,
  display: boolean,
  caret?: number,
): string | null {
  // Never run someone's macro definitions a dozen times over.
  if (tex.length > MAX_EQUATION_CHARS || definesMacros(tex)) return null;
  // Shared macros work in a half-typed equation too, within the page's time.
  const known = macrosFor(tex, sharedMacros());
  if (known && !hasMacroTime()) return null;
  let tokens = 0;
  const started = known ? performance.now() : 0;
  let found: string | null = null;
  for (const draft of draftsOf(tex, caret)) {
    const { html, error } = renderMathUncached(draft, display, undefined, known, (count) => {
      tokens += count;
    });
    if (!error) {
      found = html;
      break;
    }
    if (tokens > COSTLY_TOKENS) break;
  }
  if (tokens > COSTLY_TOKENS) spendMacroTime(performance.now() - started);
  return found;
}

/**
 * Preview HTML as top-level blocks, one element per entry, so the preview can
 * patch only what changed.
 * Never nests block <div> math inside <p> (browsers "fix" that and scramble content).
 */
export function renderNoteBlocks(text: string): string[] {
  return renderNoteParts(text).map((part) => part.html);
}

/** The preview's blocks with the source range of each. */
export function renderNoteParts(text: string, hold?: HoldEquation): NotePart[] {
  return renderParts(parseCached(text, 1), hold, text);
}

function renderParts(
  { segments, emphasis, items }: Parsed,
  hold?: HoldEquation,
  source?: string,
): NotePart[] {
  // Rendered maths is some hundred times longer than its source. Comparing the
  // markup of a long note on every key would cost more than rendering the edit.
  const keyFor = (kind: string, html: string, from: number, to: number) =>
    source === undefined
      ? html
      : `${kind}${html.length}:${source.slice(from, to)}`;
  const marks = emphasis.length > 0 ? tagsOf(emphasis) : [];
  let nextMark = 0;
  /** A line of prose: its words escaped, its bold and italic marks as tags. */
  const proseHtml = (line: string, from: number): string => {
    let html = "";
    let at = 0;
    for (; nextMark < marks.length; nextMark += 1) {
      const mark = marks[nextMark]!;
      if (mark.from >= from + line.length) break;
      html += escapeText(line.slice(at, mark.from - from)) + mark.tag;
      at = mark.to - from;
    }
    return html + escapeText(line.slice(at));
  };
  const empty: NotePart = {
    html: `<p class="preview-empty"></p>`,
    from: 0,
    to: 0,
    key: "",
  };
  if (segments.length === 0) return [empty];

  const blocks: NotePart[] = [];
  /** Markup that its source alone does not decide: an error, or a draft. */
  let special = "";
  /**
   * Lines of the paragraph being built, with where each one ends. `first` is
   * the first character of the markup: reading it from `html` would make the
   * browser copy the whole line together, which it seldom needs.
   */
  let lines: Array<{ first: string; html: string; from: number; to: number }> = [];

  const addInline = (html: string, from: number, to: number) => {
    const last = lines.at(-1);
    if (!last) lines.push({ first: html.charAt(0), html, from, to });
    else {
      last.first ||= html.charAt(0);
      last.html += html;
      last.to = to;
    }
  };

  const flushInline = () => {
    let para: typeof lines = [];
    let list: { item: ListItem; lines: typeof lines } | null = null;
    const flushList = () => {
      if (!list) return;
      const { item, lines: rows } = list;
      const { from } = rows[0]!;
      const { to } = rows.at(-1)!;
      const start = item.number ?? 1;
      const inner = rows.map((row) => `<li>${row.html}</li>`).join("");
      const html =
        item.number === null
          ? `<ul>${inner}</ul>`
          : `<ol${start === 1 ? "" : ` start="${start}"`}>${inner}</ol>`;
      blocks.push({ html, from, to, key: keyFor(`l${special}`, html, from, to) });
      list = null;
    };
    const flushPara = () => {
      if (para.length > 0) {
        const html = `<p>${para.map((line) => line.html).join("<br />")}</p>`;
        const { from } = para[0]!;
        const { to } = para.at(-1)!;
        blocks.push({ html, from, to, key: keyFor(`p${special}`, html, from, to) });
      }
      para = [];
    };
    for (const line of lines) {
      const item = items.get(line.from);
      const words = item && line.html.slice(item.marker.length);
      if (item && words?.trim()) {
        flushPara();
        if (list && (list.item.number === null) !== (item.number === null)) flushList();
        list ??= { item, lines: [] };
        list.lines.push({ ...line, html: words });
        continue;
      }
      if (list && /^ {2,}\S/.test(line.html)) {
        const last = list.lines.at(-1)!;
        last.html += `<br />${line.html.trimStart()}`;
        last.to = line.to;
        continue;
      }
      flushList();
      if (!line.html) {
        flushPara();
        continue;
      }
      const sketch = line.first === "[" ? sketchIdOf(line.html) : null;
      if (sketch) {
        flushPara();
        // Its strokes change without the text, so the markup is the key.
        const canEdit = source !== undefined && canEditSketches();
        const html = sketchBlockHtml(sketch, readSketch(sketch), canEdit);
        blocks.push({ html, from: line.from, to: line.to, key: html });
        continue;
      }
      const heading = /[#\\]/.test(line.first) ? headingHtml(line.html) : null;
      if (heading) {
        flushPara();
        const { from, to } = line;
        const key = keyFor(`h${special}`, heading, from, to);
        blocks.push({ html: heading, from, to, key });
      } else {
        para.push(line);
      }
    }
    flushList();
    flushPara();
    lines = [];
    special = "";
  };

  for (const seg of segments) {
    if (seg.type === "text") {
      let at = seg.from;
      seg.content.split("\n").forEach((line, i) => {
        // A comment is dropped from the text, so offsets here can run short.
        if (i > 0) lines.push({ first: "", html: "", from: at, to: at });
        addInline(proseHtml(line, at), at, at + line.length);
        at += line.length + 1;
      });
      continue;
    }
    const { html: drawn, error } = renderMathToHtml(seg.content, seg.display);
    let html = drawn;
    if (error) {
      const held =
        hold?.(seg) ??
        (seg.open ? renderTexDraft(seg.content, seg.display) : null);
      if (held !== null) html = held;
      if (!seg.display) special += html;
    }
    const texAttr = ` data-tex="${escapeHtml(seg.content.trim())}"`;
    if (seg.display) {
      flushInline();
      const block = `<div class="katex-display-wrap vt-tex-src"${texAttr}>${html}</div>`;
      const kind = `d${error ? html : ""}`;
      blocks.push({
        html: block,
        from: seg.from,
        to: seg.to,
        key: keyFor(kind, block, seg.from, seg.to),
      });
    } else {
      addInline(
        `<span class="vt-tex-src"${texAttr}>${html}</span>`,
        seg.from,
        seg.to,
      );
    }
  }
  flushInline();

  return blocks.length > 0 ? blocks : [empty];
}

/** Math spans whose range contains the cursor (Realtime raw-source editing). */
export function findMathAtCursor(
  text: string,
  cursor: number,
): NoteSegment | null {
  for (const seg of parseDraft(text)) {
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
  const math = parseDraft(note).filter(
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
  /** No closing delimiter yet. */
  open?: true;
  line: number;
  column: number;
  /** Absolute offsets into the note (math body). */
  from: number;
  to: number;
};

/** Line and column of offsets asked for in order, in one walk of the note. */
function lineColWalk(text: string) {
  let line = 1;
  let lineStart = 0;
  return (offset: number): { line: number; column: number } => {
    for (;;) {
      const newline = text.indexOf("\n", lineStart);
      if (newline === -1 || newline >= offset) break;
      line += 1;
      lineStart = newline + 1;
    }
    return { line, column: offset - lineStart + 1 };
  };
}

/** KaTeX parse errors for every math span, with 1-based line/column. */
export function renderNoteDiagnostics(text: string): MathDiagnostic[] {
  const diagnostics: MathDiagnostic[] = [];
  const lineColAt = lineColWalk(text);
  for (const seg of parseDraft(text)) {
    if (seg.type !== "math") continue;
    const problem = renderMathToHtml(seg.content, seg.display).error;
    // A lone `$` in prose is never an error, only maths after it that is wrong.
    const drawable =
      seg.dollar &&
      seg.open &&
      problem &&
      renderTexDraft(seg.content, seg.display) !== null;
    const error = seg.open && !seg.dollar
      ? seg.display
        ? "This \\[ has no closing \\]."
        : "This \\( has no closing \\)."
      : problem && !drawable && plainMathError(problem);
    if (!error) continue;
    const { line, column } = lineColAt(seg.bodyFrom);
    diagnostics.push({
      message: error,
      ...(seg.open ? { open: true as const } : {}),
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
