/**
 * Bold and italic in prose: `**bold**`, `*italic*`, `\textbf{}`, `\textit{}`
 * and `\emph{}`. The rules and the reasons are in docs/FORMAT.md §2.1.
 * `render-note.ts` asks here once per text, so every view and export agrees.
 */

import { consumeBraced, consumeTeXSuffix } from "./tex-groups.ts";

type Range = { from: number; to: number };

export type Emphasis = {
  /** Named as the HTML element that shows it. */
  kind: "strong" | "em";
  from: number;
  bodyFrom: number;
  bodyTo: number;
  to: number;
  /** Written as a command, not with stars. */
  tex?: true;
};

const ANY_MARK = /\*|\\(?:textbf|textit|emph)\{/g;
const COMMAND = /\\(textbf|textit|emph)(?![a-zA-Z])\{?/y;
/** Commands whose argument is a heading, so its words are prose. */
const HEADING = /\\(?:part|chapter|(?:sub){0,2}section|(?:sub)?paragraph)(?![a-zA-Z])\*?/y;
const NAME = /\\[a-zA-Z]+/y;

/** `\textbf{` as it stands at `at`, with its brace if it has one, or "". */
export function emphasisCommandAt(text: string, at: number): string {
  if (text[at] !== "\\") return "";
  COMMAND.lastIndex = at;
  return COMMAND.exec(text)?.[0] ?? "";
}

/** Every character findEmphasis does something about. */
const MARKUP = new Set("*\\%{}^_");

/** Scripts written without spaces put `**` right against the next word. */
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const isWord = (ch: string) => /[\p{L}\p{N}]/u.test(ch) && !UNSPACED.test(ch);
const isSpace = (ch: string) => ch === "" || /\s/.test(ch);

/** What stands before a product: `2 *x* 3`, `y = *x*`, `x^2 = a *b* c`. */
const IN_A_SUM = /(?:[\d=+/<>^_}]|(?<![\p{L}\p{N}'’])[b-zB-HJ-Z])[ \t]*$/u;

/** `2 *x* 3` is a sum; one with a word in it (`2019 *Nature*`) is not. */
export function isProductBefore(text: string, at: number, body: string): boolean {
  return (
    IN_A_SUM.test(text.slice(Math.max(0, at - 24), at)) &&
    !/(?<!\\)\p{L}{2}/u.test(body.slice(0, 200))
  );
}

type Stars = { from: number; left: number };
/** The braces of one `\textbf{`, or the line itself. */
type Frame = {
  command: { from: number; bodyFrom: number; kind: Emphasis["kind"] } | null;
  /** At most one opener of each length, so a closer is found at once. */
  stars: Stars[];
  /** Plain `{` waiting for their `}`. */
  braces: number;
};

/** The words without their marks, for one line shown as plain text. */
export function withoutEmphasis(line: string): string {
  let out = "";
  let at = 0;
  const marks = findEmphasis(line, [], []).flatMap((mark) => [
    { from: mark.from, to: mark.bodyFrom },
    { from: mark.bodyTo, to: mark.to },
  ]);
  for (const mark of marks.sort((a, b) => a.from - b.from)) {
    out += line.slice(at, mark.from);
    at = mark.to;
  }
  return out + line.slice(at);
}

/** `maths` and `code` are in order; what they hold is never a mark. */
export function findEmphasis(
  text: string,
  maths: readonly (Range & { display: boolean })[],
  code: readonly Range[],
): Emphasis[] {
  const found: Emphasis[] = [];
  let m = 0;
  let c = 0;
  let pos = 0;

  /** Reads up to the end of the line, or past what carries on over it. */
  const readLine = (from: number, end: number): number => {
    const frames: Frame[] = [{ command: null, stars: [], braces: 0 }];
    let i = from;
    /** Where the next maths or code starts; plain letters before it are quick. */
    let quickTo = from;
    while (i < end) {
      if (i < quickTo && !MARKUP.has(text[i]!)) {
        i += 1;
        continue;
      }
      while (c < code.length && code[c]!.to <= i) c += 1;
      while (m < maths.length && maths[m]!.to <= i) m += 1;
      const span = [code[c], maths[m]].find((range) => range && range.from <= i);
      if (span) {
        // A display equation is a block of its own, as a line break would be.
        if (span.to > end || ("display" in span && span.display)) return span.to;
        i = span.to;
        continue;
      }
      quickTo = Math.min(code[c]?.from ?? end, maths[m]?.from ?? end);
      const frame = frames.at(-1)!;
      const ch = text[i]!;
      if (ch === "%") return end;
      if (ch === "\\") {
        const command = emphasisCommandAt(text, i);
        if (command.endsWith("{")) {
          const kind = command === "\\textbf{" ? "strong" : "em";
          const bodyFrom = i + command.length;
          frames.push({ command: { from: i, bodyFrom, kind }, stars: [], braces: 0 });
          i = bodyFrom;
          continue;
        }
        HEADING.lastIndex = i;
        if (HEADING.test(text)) {
          i = HEADING.lastIndex;
          continue;
        }
        NAME.lastIndex = i;
        if (NAME.test(text)) {
          const name = NAME.lastIndex;
          const after = consumeTeXSuffix(text, name);
          i = after > end ? name : after;
        } else i += 2;
        continue;
      }
      if ((ch === "^" || ch === "_") && text[i + 1] === "{") {
        const after = consumeBraced(text, i + 1);
        i = after > end ? i + 2 : Math.max(after, i + 2);
        continue;
      }
      if (ch === "{") frame.braces += 1;
      else if (ch === "}") {
        if (frame.braces > 0) frame.braces -= 1;
        else if (frame.command) {
          frames.pop();
          const { from, bodyFrom, kind } = frame.command;
          if (text.slice(bodyFrom, i).trim()) {
            found.push({ kind, from, bodyFrom, bodyTo: i, to: i + 1, tex: true });
          }
        }
      }
      if (ch !== "*") {
        i += 1;
        continue;
      }
      let run = 1;
      while (text[i + run] === "*") run += 1;
      if (run <= 3) readStars(frame.stars, i, run, from, end);
      i += run;
    }
    return end;
  };

  const readStars = (
    open: Stars[],
    at: number,
    run: number,
    lineFrom: number,
    end: number,
  ) => {
    const before = at === lineFrom && text[at - 1] === "\n" ? "" : (text[at - 1] ?? "");
    const after = at + run >= end ? "" : text[at + run]!;
    // `x^*`, `x_*` and `\\*` are not marks.
    if (/[\\^_]/.test(before) && !(before === "_" && run > 1)) return;

    let left = run;
    if (!isSpace(before) && !/[([{]/.test(before) && !isWord(after)) {
      while (left > 0) {
        const n = open.findLastIndex(
          (stars) => stars.left === left || stars.left === 3 || left === 3,
        );
        if (n === -1) break;
        const stars = open[n]!;
        const size = Math.min(stars.left, left) >= 2 ? 2 : 1;
        const close = at + run - left;
        const from = stars.from + stars.left - size;
        const bodyFrom = from + size;
        if (size === 2 || !isProductBefore(text, from, text.slice(bodyFrom, close))) {
          const kind = size === 2 ? "strong" : "em";
          found.push({ kind, from, bodyFrom, bodyTo: close, to: close + size });
        }
        left -= size;
        stars.left -= size;
        open.length = n;
        if (stars.left > 0) hold(open, stars);
      }
      if (left < run) return;
    }
    if (isSpace(after) || /[)\]},.;:!?]/.test(after)) return;
    if (isWord(before) || /[)\]}$]/.test(before)) return;
    hold(open, { from: at, left: run });
  };

  const hold = (open: Stars[], stars: Stars) => {
    const older = open.findIndex(({ left }) => left === stars.left);
    if (older !== -1) open.splice(older, 1);
    open.push(stars);
  };

  for (;;) {
    ANY_MARK.lastIndex = pos;
    const next = ANY_MARK.exec(text);
    if (!next) break;
    const lineFrom = Math.max(pos, text.lastIndexOf("\n", next.index) + 1);
    const lineEnd = text.indexOf("\n", next.index);
    pos = readLine(lineFrom, lineEnd === -1 ? text.length : lineEnd);
    if (pos <= next.index) pos = next.index + 1;
  }
  return found.sort((a, b) => a.from - b.from);
}
