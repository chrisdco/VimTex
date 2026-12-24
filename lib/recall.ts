import { splitRows } from "./check-steps/derivation.ts";
import { findCommentStart, parseDraft, renderNoteToHtml } from "./render-note.ts";

/**
 * "Test yourself": makes questions from a note by plain rules. Nothing is
 * guessed or sent anywhere; where no rule gives a sensible prompt there is no
 * question. A silly question is worse than a missing one.
 */

export type RecallQuestion = {
  /** Made from the words of the question, so it survives edits elsewhere. */
  id: string;
  kind: "meaning" | "statement" | "equation" | "next-line";
  /** What to do, in a few words. */
  ask: string;
  /** Prompt and answer are note source, for renderNoteToHtml. */
  prompt: string;
  answer: string;
  /** The heading it sits under, when the prompt is not that heading. */
  section: string;
  /** Where it came from, and the text there, to find it again after edits. */
  from: number;
  source: string;
};

type Line = { type: "line"; text: string; from: number; to: number };
type Heading = { type: "heading"; text: string; from: number; to: number };
type Display = { type: "display"; tex: string; open: boolean; from: number; to: number };
type Item = Line | Heading | Display | { type: "blank"; from: number; to: number };

const HEADING =
  /^(?:#{1,6}\s+(.+?)|\\(?:part|chapter|section|subsection|subsubsection)\*?\{(.+)\})\s*$/;
const LABEL =
  /^\s*(?:\*\*|\\textbf\{)?(Definition|Theorem|Lemma|Proposition|Corollary|Axiom|Law|Postulate)s?\b\s*([A-Z]?\d+(?:\.\d+)*)?\s*(?:\(([^()]{2,80})\))?\s*(?:([.:])\s*(?:\*\*|\})?|(?:\*\*|\})\s*[.:]?|$)\s*/;
/** "**Group**: a set…", "A **group** is a set…", "\textbf{Group} means…" */
const BOLD =
  /^\s*(?:[-*]\s+)?(?:(?:An?|The)\s+)?(?:\*\*([^*]{2,60})\*\*|\\textbf\{([^{}]{2,60})\})\s*(?:[:=–—-]+|\b(?:is|are|means?|says|states)\b)?\s*/;
const CALLED =
  /\b(?:called|known as|said to be)\s+(?:an?\s+|the\s+)?(?:\*\*([^*]{2,60})\*\*|\\textbf\{([^{}]{2,60})\})/;
const NOT_A_TERM =
  /^(?:notes?|remarks?|examples?|warning|todo|proof|questions?|exercises?|answers?|important|recall|solutions?|homework|hint|steps?|case|idea|aside|summary|key|why|how|what|definition|theorem|lemma|proposition|corollary|axiom|law|postulate|nb|careful|not|never|always)\b/i;
/** Labels of a note's own bookkeeping. "Given that" may be one, "Time dilation" is not. */
const ONLY_A_LABEL =
  /^(?:(?:exam|tip|due|deadline|reminder|homework|reading)\b.*|[qa]|given|find|date|goals?|aims?|units?|topics?|reference|sources?|today|next(?: time)?|results?|conclusion|checks?|method|intuition|motivation|claim|setup|problems?|part|tasks?|observation|table|figure|input|output|let|suppose|assume|show|calculate|compute|evaluate|solve|where|time|space)$/i;
const NEW_PART = /^\s*(?:\*\*|\\textbf\{|\\emph\{)?(?:Proof|Example|Remark|Note|Solution|Exercise)s?\b/;

/** Words that say nothing about which equation is wanted. */
const EMPTY_WORDS = new Set(
  `so then thus hence therefore we get have has which gives give it its follows follow that is are the this these
  those and now where or us by from using use above below as to an in on of for can be was were written write note
  recall next finally also but because since obtain see find with equation equations formula formulas expression
  following let if when here there simplifies simplify becomes become rearranging rearrange substituting substitute
  expanding expand solving solve integrating integrate differentiating differentiate multiply multiplying divide
  dividing both sides plug plugging equals equal reduces compute display example examples notes lecture lectures week
  chapter day section part introduction summary homework problem problems question questions exercise exercises
  solution solutions answer answers proof review untitled misc title vimtex put into back our you may must will not
  same way line lines result results leads yields say says means mean need want know do does first second third last
  one two three working out steps step again just only more some such any all let's know`.split(/\s+/),
);

const MAX_ANSWER = 1_500;
const MAX_PROMPT = 240;

const plain = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, "$1").trim();
const squash = (text: string) => text.replace(/\s+/g, "");
/** "\\begin{theorem}[Bayes]" on its own line: a frame, not words. */
const FRAME = /^\s*(?:\\(?:begin|end)\{[a-zA-Z]+\*?\}\s*(?:\[[^\]]*\])?\s*)+$/;
const ENDS = /[.!?]\s*$/;

/** Do the words already hold the equation, or one side of it? */
function givesAway(sentence: string, tex: string): boolean {
  const bare = (text: string) => squash(text).replace(/\\[dt]frac/g, "\\frac").replace(/[{}]|\\[,;:!]|[.,]$/g, "");
  const said = bare(sentence);
  if (said.includes(bare(tex))) return true;
  const sides = tex.split("=");
  // A short side, such as "0" or "2x", may be there by chance.
  return sides.length === 2 && bare(sides[1]!).length > 3 && said.includes(bare(sides[1]!));
}

/** Does this say what is being asked for, rather than "so we get"? */
function saysSomething(text: string): boolean {
  const words = text
    .replace(/\\\(.*?\\\)|\\[a-zA-Z]+/g, " ")
    .toLowerCase()
    .match(/\p{L}[\p{L}'’-]*/gu);
  return (words ?? []).some((word) => word.length > 2 && !EMPTY_WORDS.has(word));
}

/** A short stable name for some text (FNV-1a, twice over). */
function nameOf(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

function itemsOf(note: string): Item[] {
  const items: Item[] = [];
  const addLines = (from: number, to: number) => {
    let at = from;
    while (at <= to) {
      const found = note.indexOf("\n", at);
      const end = found === -1 || found > to ? to : found;
      const raw = note.slice(at, end);
      const comment = findCommentStart(raw);
      const text = comment === -1 ? raw : raw.slice(0, comment);
      const heading = text.match(HEADING);
      const range = { from: at, to: end };
      if (heading) items.push({ type: "heading", text: (heading[1] ?? heading[2])!, ...range });
      else if (FRAME.test(text)) items.push({ type: "blank", ...range });
      else if (text.trim()) items.push({ type: "line", text, ...range });
      // The rest of an equation's own line is not a blank line.
      else if ((at > from || from === 0) && end < to) items.push({ type: "blank", ...range });
      at = end + 1;
    }
  };
  let at = 0;
  for (const seg of parseDraft(note)) {
    if (seg.type !== "math" || !seg.display) continue;
    addLines(at, seg.from);
    items.push({ type: "display", tex: seg.content, open: !!seg.open, from: seg.from, to: seg.to });
    at = seg.to;
  }
  addLines(at, note.length);
  return items;
}

const RELATION = /^\s*(?:&|\\quad|\\[,;:! ]|\s)*(?:=|<|>|\\(?:leq?|geq?|approx|sim|equiv|to|Rightarrow|implies|iff|Leftrightarrow|Longrightarrow|therefore)(?![a-zA-Z]))/;
const PLAIN_COMMANDS = /\\(?:frac|dfrac|tfrac|sqrt|cdot|times|pm|left|right|quad|[,;:! ])(?![a-zA-Z])/g;

/** One line leading to the next, not a list of separate equations. */
function carriesOn(before: string, row: string): boolean {
  if (RELATION.test(row)) return true;
  if (!before.includes("=") || !row.includes("=")) return false;
  // Solving for something: 2x + 3 = 7, then 2x = 4.
  const a = before.replace(PLAIN_COMMANDS, " ");
  const b = row.replace(PLAIN_COMMANDS, " ");
  if (/\\[a-zA-Z]/.test(a + b)) return false;
  const letters = b.match(/[a-zA-Z]/g);
  return !!letters && letters.every((letter) => a.includes(letter));
}

function asRows(rows: string[]): string {
  const cells = rows.some((row) => /(?<!\\)&/.test(row))
    ? rows
    : rows.map((row) => `& ${row.trim()}`);
  return `\\[\\begin{aligned}${cells.join(" \\\\ ")}\\end{aligned}\\]`;
}

/** The last sentence before an equation, without its closing colon. */
function lastSentence(text: string): string {
  const parts = plain(text).split(/(?<=[a-z)\d]{2}[.!?])\s+(?=[A-Z\\])/);
  // "Markov's inequality. For X and a > 0": the first part says what is wanted.
  const from = /^(?:For|If|When|Let|Suppose|Then|Where|Here|It|This|That|They|These)\b/.test(parts.at(-1)!) ? -2 : -1;
  return parts.slice(from).join(" ").replace(/[\s:,.]+$/, "").trim();
}

/** What a definition with no name in its label defines. */
function definedTerm(text: string): string {
  const bold = text.match(CALLED) ?? text.match(/\*\*([^*]{2,60})\*\*|\\(?:textbf|emph)\{([^{}]{2,60})\}/);
  if (bold) return (bold[1] ?? bold[2])!;
  const called = text.match(/\bcalled\s+(?:an?\s+|the\s+)?([a-z][a-z-]+(?: [a-z][a-z-]+)?)(?=\s+(?:if|when|iff)\b|[.,])/);
  if (called) return called[1]!;
  return text.match(/^(?:An?|The)\s+([a-z][a-z-]*(?: [a-z][a-z-]*){0,3}?)\s+(?:is|are|means|of|on|from)\b/)?.[1] ?? "";
}

/** Every question the note holds, in its order. */
export function buildQuestions(note: string): RecallQuestion[] {
  const items = itemsOf(note);
  const questions: RecallQuestion[] = [];
  const seen = new Set<string>();
  let section = "";

  const add = (
    kind: RecallQuestion["kind"],
    ask: string,
    prompt: string,
    answer: string,
    from: number,
    to: number,
  ): boolean => {
    prompt = plain(prompt);
    answer = plain(answer);
    if (!prompt || !answer || answer.length > MAX_ANSWER) return false;
    if (kind !== "next-line" && prompt.length > MAX_PROMPT) return false;
    const id = nameOf(`${kind}|${squash(prompt)}|${squash(answer)}`);
    if (seen.has(id)) return true;
    seen.add(id);
    questions.push({
      id,
      kind,
      ask,
      prompt,
      answer,
      section: section === prompt ? "" : section,
      from,
      source: note.slice(from, to),
    });
    return true;
  };

  /** One past the last item of the paragraph starting at `i`. */
  const endOfPart = (i: number): number => {
    let end = i + 1;
    for (; end < items.length; end += 1) {
      const item = items[end]!;
      const before = items[end - 1]!;
      if (item.type === "heading") break;
      if (item.type === "blank") {
        // "… such that:", a blank line, then the equation itself.
        const next = items[end + 1];
        if (next?.type === "display" && before.type === "line" && /[:,]\s*$/.test(before.text)) continue;
        break;
      }
      if (item.type === "line" && (LABEL.test(item.text) || NEW_PART.test(item.text))) break;
      if (item.type === "line" && !CALLED.test(item.text) && isTerm(item.text)) break;
    }
    return end;
  };
  const written = (i: number, end: number) =>
    items.slice(i, end).every((item) => item.type !== "display" || !item.open);

  const statement = (i: number, line: Line): number => {
    const label = line.text.match(LABEL);
    if (!label) return i;
    const [head, word, number, name] = label;
    let start = i;
    let from = line.from + head.length;
    if (!line.text.slice(head.length).trim()) {
      // The label has a line of its own.
      start = i + 1;
      if (items[start]?.type === "blank") start += 1;
      const next = items[start];
      if (next?.type !== "line" && next?.type !== "display") return i;
      if (next.type === "line" && (LABEL.test(next.text) || NEW_PART.test(next.text))) return i;
      from = next.from;
    }
    const end = endOfPart(start);
    if (!written(start, end)) return end;
    const to = items[end - 1]!.to;
    const body = note.slice(from, to);
    const title = [word, number].filter(Boolean).join(" ");
    if (word === "Definition") {
      const term = name ?? definedTerm(body);
      if (term) add("meaning", "What does this mean?", term, body, line.from, to);
      return end;
    }
    if (name) {
      add("statement", "What does it say?", `${title} (${name})`, body, line.from, to);
      return end;
    }
    const then = body.match(/^\s*((?:If|Let|Suppose|When|For)\b[\s\S]{8,}?)[,.]?\s+then\b/);
    if (then) {
      add("statement", `Finish ${title}`, `${then[1]}, then …`, body, line.from, to);
    }
    return end;
  };

  const meaning = (i: number, line: Line): number => {
    const called = line.text.match(CALLED);
    if (!called && !isTerm(line.text)) return i;
    const match = called ?? line.text.match(BOLD)!;
    const term = (match[1] ?? match[2])!.replace(/[\s:.,]+$/, "");
    // A whole sentence is the meaning; the lines under it say other things.
    const end = !called && ENDS.test(line.text) ? i + 1 : endOfPart(i);
    if (NOT_A_TERM.test(term) || ONLY_A_LABEL.test(term) || !written(i, end)) return called ? i : end;
    const to = items[end - 1]!.to;
    const body = note.slice(called ? line.from : line.from + match[0].length, to);
    if (body.trim().split(/\s+/).length < 3 && !/[\\=^]/.test(body)) return i;
    add("meaning", "What does this mean?", term, body, line.from, to);
    return end;
  };

  const equations = (i: number): number => {
    const group: Display[] = [];
    let end = i;
    for (let at = i; at < items.length; at += 1) {
      const item = items[at]!;
      if (item.type === "blank") continue;
      if (item.type !== "display") break;
      group.push(item);
      end = at + 1;
    }
    if (group.some((item) => item.open)) return end;
    const from = group[0]!.from;
    const to = group.at(-1)!.to;

    const rows = group.flatMap((item) => splitRows(item.tex));
    const chain = rows.length > 1 && rows.every((row, n) => n === 0 || carriesOn(rows[n - 1]!, row));
    if (chain && rows.length > 2) {
      const stops = rows.length > 4 ? [rows.length >> 1, rows.length - 1] : [rows.length - 1];
      for (const stop of stops) {
        add("next-line", "What is the next line?", asRows(rows.slice(0, stop)), asRows([rows[stop]!]), from, to);
      }
      return end;
    }
    if (group.length > 6) return end;

    const before = items[i - 1];
    const above = before?.type === "blank" ? items[i - 2] : before;
    const words = above?.type === "line" ? above : null;
    let prompt = "";
    // A finished sentence above an equation does not ask for it.
    if (words && !ENDS.test(words.text) && (above === before || /:\s*$/.test(words.text))) {
      let start = i - (above === before ? 1 : 2);
      while (items[start - 1]?.type === "line") start -= 1;
      const sentence = lastSentence(note.slice(items[start]!.from, words.to).replace(/%.*$/gm, ""));
      const given = group.some((item) => givesAway(sentence, item.tex));
      // "so the roots are", under an equation, only makes sense after it.
      const carried = items[start - 1]?.type === "display" && /^\p{Ll}/u.test(sentence);
      if (saysSomething(sentence) && !ONLY_A_LABEL.test(sentence) && !given && !carried && !/^Proof\b/.test((items[start] as Line).text)) {
        prompt = sentence;
      }
    }
    if (!prompt && section && saysSomething(section)) {
      // The heading will do when nothing but "we have:" stands between.
      let at = i - 1;
      if (items[at]?.type === "blank") at -= 1;
      if (items[at]?.type === "line" && !saysSomething(lastSentence((items[at] as Line).text))) at -= 1;
      if (items[at]?.type === "blank") at -= 1;
      if (items[at]?.type === "heading") prompt = section;
    }
    if (prompt) {
      const relation = group.some((item) => /[=<>]|\\(?:leq?|geq?|approx|sim|equiv|in|to|iff|implies)(?![a-zA-Z])/.test(item.tex));
      add("equation", relation ? "Write the equation" : "Write it in maths", prompt, note.slice(from, to), from, to);
    }
    return end;
  };

  for (let i = 0; i < items.length; ) {
    const item = items[i]!;
    let next = i;
    if (item.type === "heading") section = plain(item.text);
    else if (item.type === "display") next = equations(i);
    else if (item.type === "line") {
      next = statement(i, item);
      if (next === i) next = meaning(i, item);
    }
    i = Math.max(next, i + 1);
  }
  // "Time complexity", asked twice with two answers, cannot be answered.
  const meanings = new Map<string, number>();
  const termOf = (q: RecallQuestion) => `${q.section}\n${q.prompt.toLowerCase()}`;
  for (const q of questions) {
    if (q.kind === "meaning") meanings.set(termOf(q), (meanings.get(termOf(q)) ?? 0) + 1);
  }
  return questions.filter((q) => q.kind !== "meaning" || meanings.get(termOf(q)) === 1);
}

function isTerm(text: string): boolean {
  const match = text.match(BOLD);
  if (!match) return false;
  // Bold words in the middle of a sentence are only emphasis.
  const inside = (match[1] ?? match[2])!;
  return /(?:[:=–—-]|\b(?:is|are|means?|says|states))\s*$/.test(match[0]) || /:\s*$/.test(inside);
}

export function questionHtml(source: string): string {
  return renderNoteToHtml(source);
}

/** Maths that does not draw makes no question. */
function draws(question: RecallQuestion): boolean {
  return ![question.prompt, question.answer].some((text) =>
    questionHtml(text).includes('class="math-error"'),
  );
}

export const ROUND_SIZE = 20;

/** The next round: what was missed before, then what has not come up yet. */
export function pickRound(
  questions: readonly RecallQuestion[],
  missed: ReadonlySet<string>,
  asked: ReadonlySet<string> = new Set(),
): RecallQuestion[] {
  const fresh = questions.filter((q) => !asked.has(q.id));
  const round: RecallQuestion[] = [];
  for (const q of [
    ...fresh.filter((q) => missed.has(q.id)),
    ...fresh.filter((q) => !missed.has(q.id)),
  ]) {
    if (round.length === ROUND_SIZE) break;
    if (draws(q)) round.push(q);
  }
  return round;
}

/** "Again" brings a question back a few later, not straight away. */
export function askAgain<T>(queue: readonly T[]): T[] {
  const [first, ...rest] = queue;
  if (first === undefined) return [];
  return [...rest.slice(0, 3), first, ...rest.slice(3)];
}

/** Where a question's source is now, however the note has changed since. */
export function findSource(note: string, question: RecallQuestion): number {
  let best = -1;
  for (let at = note.indexOf(question.source); at !== -1; at = note.indexOf(question.source, at + 1)) {
    if (best === -1 || Math.abs(at - question.from) < Math.abs(best - question.from)) best = at;
    else break;
  }
  return best === -1 ? Math.min(question.from, note.length) : best;
}

/* ---- What was missed: on this device only, as short names, not the text ---- */

export const RECALL_KEY = "vimtex:recallMissed";
const MAX_MISSED = 1_000;

export function loadMissed(): Set<string> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(RECALL_KEY) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveMissed(id: string, isMissed: boolean): void {
  const missed = loadMissed();
  missed.delete(id);
  if (isMissed) missed.add(id);
  try {
    localStorage.setItem(RECALL_KEY, JSON.stringify([...missed].slice(-MAX_MISSED)));
  } catch {
    // Private mode or a full store: this round still works.
  }
}
