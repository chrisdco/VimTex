import { parseNote } from "../render-note.ts";
import { withSharedMacros } from "../shared-macros.ts";
import {
  compare,
  maybeRounded,
  relate,
  samplePoints,
  type Example,
} from "./compare.ts";
import { PLAIN_WORDS, splitRows } from "./rows.ts";
import { CantRead, evaluate, parseTex, type Expr, type Node } from "./tex-math.ts";

export { splitRows };

/**
 * Reads the derivations in a note and says, for each line, whether it seems to
 * follow from the one before. A wrong "does not hold" is the worst outcome, so
 * every doubt ends in "can't check".
 */

export type StepResult = "holds" | "differs" | "unknown";
export type StepMark = {
  /** Which display equation in the note, counting from 0. */
  display: number;
  /** Its TeX, to match it with the preview. */
  tex: string;
  /** Which row of it, and how many rows it has. */
  row: number;
  rows: number;
  result: StepResult;
  /** The whole message, ready to show and to read out. */
  words: string;
};

const MAX_NOTE = 60_000;
const MAX_LINES = 150;
const MAX_ROW = 600;
const CACHE_MAX = 600;

type Side = { tex: string; expr: Expr | null; why: string };
type Line = {
  display: number;
  tex: string;
  row: number;
  rows: number;
  /** Sides of the = signs. The first is null when the row starts with "=". */
  sides: (Side | null)[];
  /** Set when the whole row cannot be read. */
  why: string;
  /** A side note that could carry a condition ("since x = 2"). */
  note: boolean;
  /** The row says itself that it follows: an arrow, or "(subtract 1)". */
  linked: boolean;
};
type Relation = { a: Expr | null; b: Expr | null; vars: string[]; identity?: boolean };

const HOLDS = "Holds at every point tried.";
const cantSay = (why: string) => `Can't check this one: ${why}.`;

const sideCache = new Map<string, Side>();
function readSide(tex: string): Side {
  // Written out first: a shared macro may change what a command means.
  const key = withSharedMacros(tex.trim());
  const hit = sideCache.get(key);
  if (hit) return hit;
  let side: Side;
  try {
    side = { tex: key, expr: parseTex(key), why: "" };
  } catch (err) {
    if (!(err instanceof CantRead) && !(err instanceof RangeError)) throw err;
    side = { tex: key, expr: null, why: err instanceof CantRead ? err.message : "it is too deep" };
  }
  sideCache.set(key, side);
  if (sideCache.size > CACHE_MAX) sideCache.delete(sideCache.keys().next().value!);
  return side;
}

const compareCache = new Map<string, ReturnType<typeof compare>>();
function compareSides(a: Side, b: Side) {
  const key = `${a.tex}\u0000${b.tex}`;
  let hit = compareCache.get(key);
  if (!hit) {
    hit = compare(a.expr!, b.expr!);
    compareCache.set(key, hit);
    if (compareCache.size > CACHE_MAX) {
      compareCache.delete(compareCache.keys().next().value!);
    }
  }
  return hit;
}

/** "subtract 1", "divide both sides by 4": what was done, with no condition. */
const DOES_THIS =
  /^\W*(?:add|subtract|take|minus|multiply|times|divid(?:e|ing))(?:ing)?(?:\s+(?:both|each|sides?|by|from|to|away|off|the|\d+(?:\.\d+)?))*\W*$/i;

function readRow(raw: string, base: Pick<Line, "display" | "tex" | "row" | "rows">): Line {
  const line: Line = { ...base, sides: [], why: "", note: false, linked: false };
  let tex = raw
    .replace(/\\(notag|nonumber|hline)(?![a-zA-Z])/g, " ")
    .replace(/\\(tag\*?|label)\{[^{}]*\}/g, " ")
    .trim();
  // A reason at the end of the row: \quad \text{(expand)}
  tex = tex.replace(/(?:&|\\q?quad|\\[,;: ]|\s)*\\(?:text|mbox|textit|textrm)\{([^{}]*)\}\s*$/, (_, words: string) => {
    if (DOES_THIS.test(words)) line.linked = true;
    else if (!PLAIN_WORDS.test(words)) line.note = true;
    else if (/[a-z]/i.test(words) && !/^\W*(?:and|or|now|next|then)\W*$/i.test(words)) line.linked = true;
    return "";
  });
  const lead = /^(?:&|\s|\\q?quad|\\[,;:! ])*\\(Rightarrow|implies|iff|Leftrightarrow|Longrightarrow|therefore)(?![a-zA-Z])/;
  if (lead.test(tex)) {
    tex = tex.replace(lead, " ");
    line.linked = true;
  }
  if (tex.length > MAX_ROW) line.why = "it is too long";
  else if (tex.replace(/\\&/g, "").split("&").length > 3) line.why = "it holds more than one equation";
  else if (/\\text|\\mbox/.test(tex)) line.why = "it has words in it";
  else if (/\\(?:approx|sim|simeq|cong|equiv|neq|ne|leq?|geq?|l?ll|ggg?|lt|gt|to|rightarrow|Rightarrow|implies|iff|Leftrightarrow|in|propto|mapsto|pm|mp)(?![a-zA-Z])|[<>≤≥≈≠±]|:=|==/.test(tex)) {
    line.why = "it uses a sign other than =";
  }
  // y = 2x \quad x = 3: the gap parts two equations.
  else if (/=[\s\S]*\\q?quad(?![a-zA-Z])[\s&]*[^\s&=][\s\S]*=/.test(tex)) line.why = "it holds more than one equation";
  const parts = tex.replace(/&/g, " ").split(/=(?![^{]*\})/);
  line.sides = parts.map((p, i) =>
    i === 0 && parts.length > 1 && !p.replace(/\\q?quad|\\[,;:! ]/g, "").trim() ? null : readSide(p),
  );
  return line;
}

/** Words that say the usual rules for numbers may not apply in this note. */
const OTHER_RULES =
  /\b(?:mod(?:ulo|ular)?|binary|hexadecimal|boolean|matri(?:x|ces)|vectors?|sets?|complex|imaginary|approx\w*|unit circle)\b|\\(?:p?mod|bmod|equiv|mathbb)(?![a-zA-Z])/i;

type Group = Line[];

/** Derivations: runs of display equations with at most plain linking words between. */
function readNote(note: string): { groups: Group[]; prose: string[]; hasIntegral: boolean } {
  const groups: Group[] = [];
  const prose: string[] = [];
  let group: Group = [];
  let gap = "";
  let display = -1;
  let lines = 0;
  for (const seg of parseNote(note)) {
    if (seg.type === "text" || !seg.display) {
      gap += seg.content;
      continue;
    }
    display += 1;
    if (gap.trim()) prose.push(...gap.split("\n"));
    if (group.length && (!PLAIN_WORDS.test(gap) || /\b(?:and|or)\W*$/i.test(gap))) {
      groups.push(group);
      group = [];
    }
    const rows = splitRows(seg.content);
    gap = "";
    lines += rows.length;
    if (lines > MAX_LINES) break;
    rows.forEach((raw, row) => {
      const line = readRow(raw, { display, tex: seg.content.trim(), row, rows: rows.length });
      group.push(line);
    });
  }
  if (gap.trim()) prose.push(...gap.split("\n"));
  if (group.length) groups.push(group);
  return { groups, prose, hasIntegral: /\\i?int(?![a-zA-Z])|\\frac\{\\?d|'/.test(note) };
}

const LETTER = /\\[a-zA-Z]+|(?<![a-zA-Z])[a-zA-Z](?![a-zA-Z])/g;
const looseLetters = (text: string) =>
  [...new Set([...text.matchAll(LETTER)].map((m) => m[0].replace("\\", "")))];

/** Letters pinned down in prose or inline maths: "with x = 2", "for x > 0". */
function proseLetters(prose: string[]): Set<string> {
  const out = new Set<string>();
  for (const text of prose) {
    if (/[=<>≤≥≠≈∈]|\\(?:approx|equiv|neq?|leq?|geq?|in|to)(?![a-zA-Z])|\bmod/.test(text)) {
      looseLetters(text).forEach((l) => out.add(l));
    }
  }
  return out;
}

const union = (...lists: string[][]) => [...new Set(lists.flat())].sort();
const sameList = (a: string[], b: string[]) => a.join() === b.join();
const root = (name: string) => name.split("_")[0]!;

/**
 * Is there anything in the note that ties these letters together, such as
 * x^2 + y^2 = 1? A relation that only defines a letter not used here does not.
 */
function tied(vars: string[], relations: Relation[]): boolean {
  let left = relations.filter((r) => {
    if (!r.a || !r.b) return true;
    r.identity ??= compare(r.a, r.b).kind === "same";
    return !r.identity;
  });
  for (;;) {
    const kept = left.filter(
      (r) =>
        !r.vars.some(
          (v) => !vars.includes(v) && !left.some((o) => o !== r && o.vars.includes(v)),
        ),
    );
    if (kept.length === left.length) break;
    left = kept;
  }
  return left.some((r) => r.vars.length > 0);
}

function show(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e7) return String(n);
  return String(Number(n.toPrecision(5))).replace("e+", "e");
}

function exampleWords({ at, left, right }: Example): string {
  let [a, b] = [show(left), show(right)];
  if (a === b) [a, b] = [String(left), String(right)];
  const names = Object.keys(at);
  if (!names.length) return `${a} and ${b}`;
  return `at ${names.map((n) => `${n} = ${show(at[n]!)}`).join(", ")}: ${a} and ${b}`;
}

const RULES_WHY = "the note mentions maths where the usual rules may not apply";

type Verdict = { result: StepResult; words: string };
const unknown = (why: string): Verdict => ({ result: "unknown", words: cantSay(why) });

type Context = {
  relations: Relation[];
  prose: Set<string>;
  hasIntegral: boolean;
  noted: boolean;
  otherRules: boolean;
};

/** Two expressions joined by an = sign. */
function judgeEqual(a: Side, b: Side, ctx: Context): Verdict {
  if (!a.expr || !b.expr) return unknown(a.expr ? b.why : a.why);
  const c = compareSides(a, b);
  if (c.kind === "same") {
    const base = c.logBase && c.logBase !== Math.E ? ` Here log is read as base ${c.logBase}.` : "";
    return { result: "holds", words: HOLDS + base };
  }
  if (c.kind === "unsure") {
    return unknown(c.why + (c.example ? `, for example ${exampleWords(c.example)}` : ""));
  }
  const doubt = a.expr.doubts[0] ?? b.expr.doubts[0];
  if (doubt) return unknown(doubt);
  const vars = union(a.expr.vars, b.expr.vars);
  if (!sameList(a.expr.vars, b.expr.vars)) {
    return unknown("the letters change here, so something may have been put in");
  }
  if (maybeRounded(a.expr, b.expr, c.example)) {
    return unknown(`the two sides are close (${exampleWords(c.example)}), so this may be rounding`);
  }
  if (vars.some((v) => /^[CK]$/.test(root(v)) || (ctx.hasIntegral && /^[ckA]$/.test(root(v))))) {
    return unknown("a constant may have been renamed");
  }
  if (ctx.otherRules) return unknown(RULES_WHY);
  if (ctx.noted) return unknown("the note beside it may add a condition");
  if (vars.length && (vars.some((v) => ctx.prose.has(root(v))) || tied(vars, ctx.relations))) {
    return unknown("another line in the note says something about these letters");
  }
  return { result: "differs", words: `Does not hold, for example ${exampleWords(c.example)}.` };
}

type Equation = { l: Side; r: Side };
const CIRCULAR = /\\(?:sin|cos|tan|sec|csc|cot)(?![a-zA-Z])/;
const constantSolution = (e: Equation) =>
  Boolean(e.l.expr?.lone && e.r.expr && e.r.expr.vars.length === 0);

type Solved = { name: string; value: number; slope: number; rest: number };

/** If this is a straight-line equation in one letter, the value that solves it. */
function solveLine(e: Equation): Solved | null {
  const [l, r] = [e.l.expr!, e.r.expr!];
  const vars = union(l.vars, r.vars);
  if (vars.length !== 1 || l.branchy || r.branchy) return null;
  const name = vars[0]!;
  const gap = (x: number) =>
    evaluate(l.node, { [name]: x }).v - evaluate(r.node, { [name]: x }).v;
  const [c, y1] = [gap(0), gap(1)];
  const m = y1 - c;
  if (!Number.isFinite(m) || Math.abs(m) < 1e-9) return null;
  for (const x of [-3.7, 0.41, 2.83, 9.6, 31.3]) {
    if (!(Math.abs(gap(x) - (m * x + c)) <= 1e-9 * (1 + Math.abs(m * x) + Math.abs(c)))) return null;
  }
  return { name, value: -c / m, slope: m, rest: c };
}

const pieces = (e: Equation) =>
  `${e.l.tex}=${e.r.tex}`
    .replace(/\\(?:left|right|q?quad|cdot|times)(?![a-zA-Z])|\\[,;:! ]|[\s{}]/g, "")
    .match(/\\[a-zA-Z]+|\d+(?:\.\d+)?|./g) ?? [];

/**
 * Was this line made from the one above, with a slip? Or are they two separate
 * equations? A step makes the line shorter and keeps the letter's total: 2x + 1 = 5,
 * then 2x = 6. If x is gathered up, the plain numbers stay instead.
 */
function looksLikeStep(old: Equation, now: Equation, solved: Solved): boolean {
  const before = solveLine(old);
  if (!before) return false;
  const [was, is] = [pieces(old), pieces(now)];
  if (is.length >= was.length) return false;
  const near = (a: number, b: number) => Math.abs(Math.abs(a) - Math.abs(b)) < 1e-9 * (1 + Math.abs(a));
  const count = (list: string[]) => list.filter((p) => p === solved.name || p === `\\${solved.name}`).length;
  return near(before.slope, solved.slope) || (count(is) < count(was) && near(before.rest, solved.rest));
}

function sidesAt(e: Equation, p: Record<string, number>) {
  const left = evaluate(e.l.expr!.node, p);
  const right = evaluate(e.r.expr!.node, p);
  // Both sides are worked out from a value that carries its own rounding.
  const slack = 1e-13 * (Math.abs(left.v) + Math.abs(right.v) + 1);
  return {
    left: left.v,
    right: right.v,
    r: relate({ ...left, e: left.e + slack }, { ...right, e: right.e + slack }),
  };
}

const contains = (n: Node, name: string): boolean =>
  n.k === "var" ? n.name === name : n.k !== "num" && (contains(n.a, name) || ("b" in n && contains(n.b, name)));

/** An equation written under another equation. */
function judgeEquation(prev: Equation[], now: Equation, line: Line, ctx: Context): Verdict {
  if (!now.l.expr || !now.r.expr) return unknown(now.l.expr ? now.r.why : now.l.why);
  const old = prev[prev.length - 1]!;
  if (!old.l.expr || !old.r.expr) return unknown(`the line before could not be read (${old.l.expr ? old.r.why : old.l.why})`);
  const [ol, or, nl, nr] = [old.l.expr, old.r.expr, now.l.expr, now.r.expr];
  if ([ol, or, nl, nr].some((x) => x.bareLog)) return unknown("log is written with no base");

  const oldIdentity = compareSides(old.l, old.r).kind === "same";
  const newIdentity = compareSides(now.l, now.r);
  const oldVars = union(ol.vars, or.vars);
  const newVars = union(nl.vars, nr.vars);

  // y = A, then y = B: compare the right sides.
  if (old.l.tex.replace(/\s/g, "") === now.l.tex.replace(/\s/g, "")) {
    const c = compareSides(old.r, now.r);
    if (c.kind === "same") return { result: "holds", words: HOLDS };
    if (oldIdentity && !nl.lone && nl.vars.length) return judgeEqual(now.l, now.r, ctx);
    const solved = solveLine(now);
    if (!constantSolution(now) && !(solved && looksLikeStep(old, now, solved))) {
      return unknown("the right sides differ, which is fine if these are two separate equations");
    }
  }
  if (newIdentity.kind === "same") {
    return { result: "holds", words: `${HOLDS} This line is true by itself.` };
  }
  if (oldIdentity) return unknown("it starts a new equation");

  // The same equation moved around: left minus right differs by a fixed factor.
  if (sameList(oldVars, newVars) && proportional(old, now)) {
    return { result: "holds", words: `${HOLDS} Both lines are the same equation, rearranged.` };
  }

  // letter = expression: put it into the line before.
  if (nl.lone && !contains(nr.node, nl.lone) && oldVars.includes(nl.lone)) {
    const name = nl.lone;
    let same = 0;
    let other = 0;
    for (const p of samplePoints(union(oldVars.filter((v) => v !== name), nr.vars))) {
      const value = evaluate(nr.node, p).v;
      const { r } = sidesAt(old, { ...p, [name]: value });
      if (r === "same") same += 1;
      else if (r !== "undefined") other += 1;
    }
    if (same > 0 && other === 0 && (nr.vars.length === 0 || same >= 10)) {
      return {
        result: "holds",
        words: `${HOLDS} Putting ${name} into the line before works. There may be other solutions.`,
      };
    }
    if (same > 0) return unknown("it fits the line before at some points only, so it may depend on a sign");
  }

  // One letter, one value: does that value fit the lines above?
  const solved = solveLine(now);
  if (solved && oldVars.length === 1 && oldVars[0] === solved.name) {
    return judgeValue(prev, now, solved, line, ctx);
  }
  return unknown("it can't tell whether this equation follows from the one before");
}

function proportional(a: Equation, b: Equation): boolean {
  const vars = union(a.l.expr!.vars, a.r.expr!.vars);
  let ratio: number | null = null;
  let seen = 0;
  for (const p of samplePoints(vars)) {
    const [al, ar] = [evaluate(a.l.expr!.node, p), evaluate(a.r.expr!.node, p)];
    const [bl, br] = [evaluate(b.l.expr!.node, p), evaluate(b.r.expr!.node, p)];
    const da = al.v - ar.v;
    const db = bl.v - br.v;
    if (!Number.isFinite(da) || !Number.isFinite(db)) continue;
    // Skip points where the difference is mostly cancellation.
    if (Math.abs(da) < 1e-4 * (Math.abs(al.v) + 1) || Math.abs(db) < 1e-4 * (Math.abs(bl.v) + 1)) continue;
    ratio ??= db / da;
    if (Math.abs(db / da - ratio) > 1e-8 * Math.abs(ratio)) return false;
    seen += 1;
  }
  return seen >= 10;
}

function judgeValue(
  prev: Equation[],
  now: Equation,
  solved: Solved,
  line: Line,
  ctx: Context,
): Verdict {
  const { name, value } = solved;
  // Look past earlier answers ("x = 2" then "x = -2") to the real equations.
  const above = prev.filter(
    (e) =>
      e.l.expr && e.r.expr && !constantSolution(e) &&
      sameList(union(e.l.expr.vars, e.r.expr.vars), [name]) &&
      compareSides(e.l, e.r).kind !== "same",
  );
  const checks = above.map((e) => ({ e, ...sidesAt(e, { [name]: value }) }));
  const last = checks[checks.length - 1];
  if (!last || prev.some((e) => !e.l.expr || !e.r.expr)) {
    return unknown("there is no earlier equation to put this value into");
  }
  if (last.r === "same") {
    return {
      result: "holds",
      words: `${HOLDS} ${name} = ${show(value)} fits the equation before. There may be other solutions.`,
    };
  }
  if (checks.some((c) => c.r === "same")) return unknown("it fits an earlier line, but not the one just before");
  if (checks.some((c) => c.r !== "different")) return unknown("the line before has no clear value there");
  const all = [now, ...above].flatMap((e) => [e.l.expr!, e.r.expr!]);
  const doubt = all.flatMap((x) => x.doubts)[0];
  if (doubt) return unknown(doubt);
  if (Math.abs(value) >= 10 && above.some((e) => CIRCULAR.test(e.l.tex + e.r.tex))) {
    return unknown("the angle may be in degrees");
  }
  if (all.some((x) => x.decimal)) return unknown("a number may have been rounded");
  if (all.some((x) => x.branchy)) return unknown("roots and powers can add or lose solutions");
  if (ctx.otherRules) return unknown(RULES_WHY);
  // 2x + 1 = 5 above 3x = 9 may just be a list of questions.
  if (!now.l.expr!.lone && !now.r.expr!.lone) {
    const old = prev[prev.length - 1]!;
    const step = line.linked || (line.row > 0 && !constantSolution(old) && looksLikeStep(old, now, solved));
    if (!step) return unknown("it may be a separate equation");
  }
  if (ctx.prose.has(root(name)) || line.note) return unknown("the text around it may add a condition");
  return {
    result: "differs",
    words: `Does not hold, for example at ${name} = ${show(value)} the line before gives ${show(last.left)} and ${show(last.right)}.`,
  };
}

const RANK: Record<StepResult, number> = { holds: 0, unknown: 1, differs: 2 };

/** A mark for every line that has something before it to be checked against. */
export function checkNote(note: string): StepMark[] {
  if (note.length > MAX_NOTE) return [];
  const { groups, prose, hasIntegral } = readNote(note);
  const marks: StepMark[] = [];
  const pinned = proseLetters(prose);
  const relations: Relation[] = [];
  const otherRules = OTHER_RULES.test(note);

  for (const group of groups) {
    let last: Side | null = null;
    let head: Side | null = null;
    const equations: Equation[] = [];
    group.forEach((line, index) => {
      const ctx: Context = { relations, prose: pinned, hasIntegral, noted: line.note, otherRules };
      const verdicts: Verdict[] = [];
      const starts = line.sides[0] !== null;
      if (line.why) {
        if (index > 0) verdicts.push(unknown(line.why));
        const vars = line.sides.flatMap((s) => looseLetters(s?.tex ?? ""));
        relations.push({ a: null, b: null, vars });
        last = null;
        if (starts) head = null;
        equations.push({ l: { tex: "", expr: null, why: line.why }, r: { tex: "", expr: null, why: line.why } });
      } else {
        const sides = line.sides;
        let from = 0;
        if (starts && sides.length > 1) {
          const now: Equation = { l: sides[0]!, r: sides[1]! };
          if (equations.length) verdicts.push(judgeEquation(equations, now, line, ctx));
          else if (index > 0) verdicts.push(unknown("the line before is not an equation"));
          equations.push(now);
          relations.push(relation(now.l, now.r));
          head = now.l;
          last = now.r;
          from = 2;
        } else if (starts) {
          // A bare expression: the start of a chain, or a line with no claim.
          if (index > 0) verdicts.push(unknown("it has no = sign"));
          head = last = sides[0]!;
          from = 1;
        } else from = 1;
        for (const side of sides.slice(from)) {
          if (!side) continue;
          const v: Verdict = last ? judgeEqual(last, side, ctx) : unknown("the line before could not be read");
          verdicts.push(v);
          // A link already marked wrong is not evidence against later lines.
          if (last && v.result === "unknown") relations.push(relation(last, side));
          last = side;
        }
        if (!starts && head && last && head !== last) {
          equations[Math.max(0, equations.length - 1)] = { l: head, r: last };
        }
      }
      if (!verdicts.length) return;
      const worst = verdicts.reduce((a, b) => (RANK[b.result] > RANK[a.result] ? b : a));
      marks.push({ display: line.display, tex: line.tex, row: line.row, rows: line.rows, ...worst });
    });
  }
  return marks;
}

function relation(a: Side, b: Side): Relation {
  return {
    a: a.expr,
    b: b.expr,
    vars: a.expr && b.expr ? union(a.expr.vars, b.expr.vars) : union(looseLetters(a.tex), looseLetters(b.tex)),
  };
}
