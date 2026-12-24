/**
 * Typed `$x$` and `$$x$$`: which dollars are maths and which are money.
 * The rules and the reasons are in docs/FORMAT.md §3.1. `render-note.ts` walks
 * the note and asks here at each `$`, so every reader of maths agrees.
 */

export type DollarSpan = {
  display: boolean;
  bodyFrom: number;
  bodyTo: number;
  to: number;
  /** No closer yet, but clearly maths: only in a draft. */
  open?: true;
};

const TEXT_GROUP =
  /\\(?:text[a-z]*|math[a-z]*|mbox|operatorname)\*?\{[^{}]*(?:\}|$)/g;
const TEXT_COMMAND = /\\(?:text[a-z]*|mbox)\*?\{/y;
const MAX_TEXT_GROUP = 2_000;
/** Two plain words in a row: a sentence between two dollars, not an equation. */
const SENTENCE = /(?<![\\a-zA-Z{])[a-zA-Z]{2,}[,.;:]?\s+[a-zA-Z]{2,}/;
/**
 * `5 and x`, `5, then y`, `20k for z`, `5/month plus t`, `5–`, `5 = US`: an
 * amount and what is said about it.
 */
const MONEY =
  /^\d[\d.,]{0,15}(?:\s*[-–—]\s*\d[\d.,]{0,15})?(?:\\%|[kKmMbB](?![a-zA-Z])|\/[a-z]+)?(?:\s*[-–—/]$|[,.;:!?)*]*\s+["'“(]*(?:[a-zA-Z]{3,}|(?:is|or|to|in|of|on|at|as|by|if|an|it|we|so|a\s+[a-z]{2,})(?![a-zA-Z])))/;
const ENDS_IN_CURRENCY = /^\d[\s\S]*\b(?:US|CA|AU|NZ|HK|SG)$/;
const WORD = /(?<![\\a-zA-Z{])[a-zA-Z]{3}/;
/** What tells half-typed maths from a price or a shell variable. */
const CLEARLY_MATHS = /\\[a-zA-Z]|[\^_]/;
const BLANK_LINE = /\n[ \t]*(?:\n|#{1,6}\s)/y;

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);

function matchesAt(re: RegExp, text: string, at: number): boolean {
  re.lastIndex = at;
  return re.test(text);
}

function endOfTextGroup(text: string, from: number): number {
  let depth = 0;
  const limit = Math.min(text.length, from + MAX_TEXT_GROUP);
  for (let i = from; i < limit; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "{") depth += 1;
    else if (text[i] === "}" && (depth -= 1) === 0) return i + 1;
  }
  return -1;
}

/**
 * The next `$` that could close the one before `from`, or where maths cannot
 * go on: a blank line, a heading, code, or a `\(` / `\[`. It is always the
 * very next dollar that decides, so a note is only ever walked once.
 */
function nextDollar(text: string, from: number): { at: number; found: boolean } {
  let i = from;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "$") return { at: i, found: true };
    if (ch === "`") break;
    if (ch === "\\") {
      if (text[i + 1] === "(" || text[i + 1] === "[") break;
      if (matchesAt(TEXT_COMMAND, text, i)) {
        const end = endOfTextGroup(text, TEXT_COMMAND.lastIndex - 1);
        if (end !== -1) {
          i = end;
          continue;
        }
      }
      i += 2;
      continue;
    }
    if (ch === "%") {
      const lineEnd = text.indexOf("\n", i);
      i = lineEnd === -1 ? text.length : lineEnd;
      continue;
    }
    if (ch === "\n" && matchesAt(BLANK_LINE, text, i)) break;
    i += 1;
  }
  return { at: Math.min(i, text.length), found: false };
}

/** How far half-typed inline maths goes: `$x^2 + y` but not `$x^2 a = 3`. */
function endOfHalfTyped(body: string): number {
  let depth = 0;
  /** The first stop inside braces that may never be closed: `$\frac{1 a = b`. */
  let inBraces = -1;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch === "\n") return inBraces === -1 ? i : inBraces;
    if (ch === "\\") {
      i += 1;
      while (/[a-zA-Z]/.test(body[i] ?? "") && /[a-zA-Z]/.test(body[i + 1] ?? "")) {
        i += 1;
      }
    } else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth <= 0) inBraces = -1;
    } else if (inBraces === -1 && /[\s,.;:]/.test(ch)) {
      const next = /^[\s,.;:]+(?=[a-zA-Z0-9])/.exec(body.slice(i, i + 12));
      if (!next || !/\s/.test(next[0])) continue;
      const word = /^[a-zA-Z]{2}/.test(body.slice(i + next[0].length));
      const goesOn = /(?:[+\-*/=<>|&(]|\\[a-zA-Z,;:!]+)$/.test(
        body.slice(Math.max(0, i - 24), i),
      );
      if (!word && goesOn) continue;
      if (depth <= 0) return i;
      inBraces = i;
    }
  }
  return inBraces === -1 ? body.length : inBraces;
}

/** The maths opened by the unescaped `$` at `at`, or null: then it is text. */
export function dollarSpanAt(
  text: string,
  at: number,
  drafts: boolean,
): DollarSpan | null {
  let run = 1;
  while (text[at + run] === "$" && run < 3) run += 1;
  // `$$$` is a price range, never an opener.
  if (run > 2) return null;
  const display = run === 2;
  const bodyFrom = at + run;
  // `US$5`, `5$ and`: a currency sign belongs to what is before it.
  if (
    !display &&
    (isSpace(text[bodyFrom]) || /[\p{L}\p{N}]/u.test(text[at - 1] ?? ""))
  ) {
    return null;
  }

  const next = nextDollar(text, bodyFrom);
  const body = text.slice(bodyFrom, next.at);
  const closes = next.found && (!display || text[next.at + 1] === "$");
  if (closes) {
    const plain = body.replace(TEXT_GROUP, "");
    if (body.trim().length > 0 && !SENTENCE.test(plain)) {
      if (display) {
        return { display, bodyFrom, bodyTo: next.at, to: next.at + 2 };
      }
      const last = body.at(-1);
      if (
        !(isSpace(last) && body.at(-2) !== "\\") &&
        !(last === "(" && body.at(-2) !== "\\") &&
        !/\d/.test(text[next.at + 1] ?? "") &&
        !MONEY.test(plain) &&
        !ENDS_IN_CURRENCY.test(plain)
      ) {
        return { display, bodyFrom, bodyTo: next.at, to: next.at + 1 };
      }
    }
  }
  if (!drafts) return null;

  if (!display) {
    const bodyTo = bodyFrom + endOfHalfTyped(body);
    return CLEARLY_MATHS.test(text.slice(bodyFrom, bodyTo))
      ? { display, bodyFrom, bodyTo, to: bodyTo, open: true }
      : null;
  }

  // `$$` starts an equation of its own only at the start of a line.
  let before = at - 1;
  while (text[before] === " " || text[before] === "\t") before -= 1;
  if (before >= 0 && text[before] !== "\n") return null;
  let to = 0;
  for (const line of body.split(/(?<=\n)/)) {
    const plain = line.replace(TEXT_GROUP, "");
    if (SENTENCE.test(plain) || (to > 1 && WORD.test(plain))) break;
    to += line.length;
  }
  if (body.slice(0, to).trim().length === 0) return null;
  // Leave the line break, so what follows keeps its own line.
  if (body[to - 1] === "\n") to -= 1;
  const bodyTo = bodyFrom + to;
  // Half of the closing `$$` is part of the equation being closed.
  const half =
    next.found &&
    isSpace(text[next.at + 1]) &&
    text.slice(bodyTo, next.at).trim() === "";
  return { display, bodyFrom, bodyTo, to: half ? next.at + 1 : bodyTo, open: true };
}

/**
 * The end of the code span or fence that opens at the backtick at `at`, or
 * `at` when nothing closes it. TeX's own quotes, ``like this'', are not code.
 */
export function endOfCode(text: string, at: number): number {
  let run = 1;
  while (text[at + run] === "`") run += 1;
  const lineEnd = text.indexOf("\n", at);
  if (run >= 3 && lineEnd !== -1 && /^[ \t]*$/.test(lineBefore(text, at))) {
    const close = text.indexOf(`\n${"`".repeat(run)}`, lineEnd);
    if (close !== -1) return close + 1 + run;
  }
  const line = text.slice(at + run, lineEnd === -1 ? text.length : lineEnd);
  for (const m of line.matchAll(/`+|''/g)) {
    if (m[0] === "''") {
      if (run === 2) return at;
    } else if (m[0].length === run) return at + run + m.index + run;
  }
  return at;
}

function lineBefore(text: string, at: number): string {
  let from = at;
  while (from > 0 && at - from < 8 && text[from - 1] !== "\n") from -= 1;
  return text.slice(from, at);
}
