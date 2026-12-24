/**
 * LaTeX macros as data: read definitions, check them, and put them back into
 * text. Pure, without KaTeX, so the server and the browser share one set of rules.
 */
import { definesMacros } from "./math-limits.ts";

export type Macro = {
  /** Without the backslash. */
  name: string;
  /** How many arguments it takes, 0 to 9. */
  args: number;
  body: string;
};

export type MacroSet = ReadonlyMap<string, Macro>;

export const MACRO_LIMITS = { count: 300, name: 40, body: 500, expanded: 2_000 } as const;

/** Changing these breaks LaTeX itself, or the note's own headings and references. */
const RESERVED = new Set(
  `begin end left right middle def gdef edef xdef let futurelet newcommand renewcommand providecommand
   newenvironment global long csname endcsname expandafter noexpand relax input include usepackage
   documentclass part chapter section subsection subsubsection paragraph subparagraph todo title author
   date maketitle label ref eqref cite citep bibliography bibliographystyle tableofcontents newpage
   clearpage pagebreak item`.split(/\s+/),
);

export function macroSet(list: readonly Macro[]): MacroSet {
  return new Map(list.map((m) => [m.name, m]));
}

export function sameMacro(a: Macro | undefined, b: Macro | undefined): boolean {
  return a?.name === b?.name && a?.args === b?.args && a?.body === b?.body;
}

/** Why this macro can't be used, as a sentence, or null when it is fine. */
export function macroProblem(macro: Macro): string | null {
  const { name, args, body } = macro;
  if (!/^[a-zA-Z]+$/.test(name)) return "A name is letters only, for example \\norm.";
  if (name.length > MACRO_LIMITS.name) return `A name can be ${MACRO_LIMITS.name} letters at most.`;
  if (RESERVED.has(name)) return `\\${name} is part of LaTeX itself. Pick another name.`;
  if (!Number.isInteger(args) || args < 0 || args > 9) return "A macro takes 0 to 9 arguments.";
  if (!body.trim()) return "The definition is empty.";
  if (body.length > MACRO_LIMITS.body) {
    return `A definition can be ${MACRO_LIMITS.body} characters at most.`;
  }
  if (/[\u0000-\u001f\u007f]/.test(body)) return "Write the definition on one line.";
  if (definesMacros(body)) return "A definition can't define other macros.";
  let depth = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === "\\") {
      i += 1;
      if (i === body.length) return "The definition ends in a lone backslash.";
      if ("()[]".includes(body[i]!)) {
        return `Leave out \\${body[i]}. The definition is already maths.`;
      }
    } else if (ch === "$") return "Leave out $. The definition is already maths.";
    else if (ch === "%") return "Write \\% for a percent sign. A plain % starts a comment.";
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth < 0) return "There is a } without its {.";
    } else if (ch === "#") {
      i += 1;
      const n = Number(body[i]);
      if (!/[1-9]/.test(body[i] ?? "")) return "After # comes the number of an argument, 1 to 9.";
      if (n > args) {
        return args === 0
          ? `The definition uses #${n}, but the macro takes no arguments.`
          : `The definition uses #${n}, but the macro takes ${args}.`;
      }
    }
  }
  return depth > 0 ? "There is a { without its }." : null;
}

const CONTROL_WORD = /\\(?:([a-zA-Z]+)|[^a-zA-Z])/g;

/** Names of the control words in some TeX, each once, in order. */
export function commandNames(tex: string): string[] {
  const names = new Set<string>();
  for (const match of tex.matchAll(CONTROL_WORD)) if (match[1]) names.add(match[1]);
  return [...names];
}

/** What is wrong with a macro only because of the others: loops and size. */
export function macroSetProblem(name: string, set: MacroSet): string | null {
  const done = new Set<string>();
  const loop = (at: string, trail: string[]): string[] | null => {
    if (trail.includes(at)) return [...trail.slice(trail.indexOf(at)), at];
    if (done.has(at)) return null;
    for (const used of commandNames(set.get(at)?.body ?? "")) {
      const found = set.has(used) ? loop(used, [...trail, at]) : null;
      if (found) return found;
    }
    done.add(at);
    return null;
  };
  const circle = loop(name, []);
  if (circle) {
    return circle.length === 2
      ? `\\${circle[0]} uses itself, so it would never end.`
      : `These use each other, so they would never end: ${circle.map((n) => `\\${n}`).join(", ")}.`;
  }
  const macro = set.get(name);
  const sample = `\\${name}${"{x}".repeat(macro?.args ?? 0)}`;
  if (expandMacros(sample, set, MACRO_LIMITS.expanded) === null) {
    return "Written out in full, this macro is too long.";
  }
  return null;
}

/** Keeps `\pi` followed by `x` from turning into `\pix`. */
function join(left: string, right: string): string {
  return /^[a-zA-Z]/.test(right) && /\\[a-zA-Z]+$/.test(left.slice(-(MACRO_LIMITS.name + 1)))
    ? `${left} ${right}`
    : left + right;
}

/** Index just after the `}` that closes the `{` at `from`, or -1. */
function closeOfGroup(text: string, from: number, limit = 10_000): number {
  let depth = 0;
  const stop = Math.min(text.length, from + limit);
  for (let i = from; i < stop; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "{") depth += 1;
    else if (text[i] === "}" && (depth -= 1) === 0) return i + 1;
  }
  return -1;
}

function readArgument(text: string, from: number): { value: string; end: number } | null {
  let i = from;
  while (/\s/.test(text[i] ?? "")) i += 1;
  if (i >= text.length || text[i] === "}") return null;
  if (text[i] === "{") {
    const end = closeOfGroup(text, i);
    return end === -1 ? null : { value: text.slice(i + 1, end - 1), end };
  }
  const word = /^\\(?:[a-zA-Z]+|[^a-zA-Z])/.exec(text.slice(i, i + 64));
  const value = word ? word[0] : text[i]!;
  return { value, end: i + value.length };
}

/**
 * Writes macros out in full, for places that don't know them. Null when the
 * result would pass `limit` characters, which also stops macros that never end.
 */
export function expandMacros(tex: string, set: MacroSet, limit = 10_000): string | null {
  let steps = 0;
  let out = "";
  let rest = tex;
  let fresh = false;
  while (rest) {
    const words = new RegExp(CONTROL_WORD);
    let match = words.exec(rest);
    while (match && !(match[1] && set.has(match[1]))) match = words.exec(rest);
    const before = match ? rest.slice(0, match.index) : rest;
    out = fresh ? join(out, before) : out + before;
    if (!match) return out.length > limit ? null : out;

    const macro = set.get(match[1]!)!;
    let end = match.index + match[0].length;
    const values: string[] = [];
    while (values.length < macro.args) {
      const arg = readArgument(rest, end);
      if (!arg) break;
      values.push(arg.value);
      end = arg.end;
    }
    if (values.length < macro.args) {
      // Not enough arguments: leave it as written.
      out = join(out, match[0]);
      rest = rest.slice(match.index + match[0].length);
      fresh = false;
      continue;
    }
    let body = "";
    for (const part of macro.body.split(/(#[1-9])/)) {
      body = join(body, /^#[1-9]$/.test(part) ? (values[Number(part[1]) - 1] ?? "") : part);
    }
    // x^\norm{a} means the whole of it; as plain text only the first piece would go up.
    if (/[\^_]\s*$/.test(out)) body = `{${body}}`;
    rest = join(body, rest.slice(end));
    fresh = true;
    steps += 1;
    if (steps > limit || out.length + rest.length > limit + tex.length) return null;
  }
  return out.length > limit ? null : out;
}

/** Names an equation defines for itself; those win over any shared macro. */
export function namesDefinedIn(tex: string): Set<string> {
  if (!definesMacros(tex)) return new Set();
  const define =
    /\\(?:(?:re)?newcommand|providecommand|[egx]?def|(?:future)?let)\*?\s*\{?\s*\\([a-zA-Z]+)/g;
  return new Set([...tex.matchAll(define)].map((m) => m[1]!));
}

/** The macros some equations need, with the ones those need in turn. */
export function macrosUsed(equations: Iterable<string>, set: MacroSet): Macro[] {
  const used = new Map<string, Macro>();
  const visit = (tex: string) => {
    const own = namesDefinedIn(tex);
    for (const name of commandNames(tex)) {
      const macro = own.has(name) ? undefined : set.get(name);
      if (!macro || used.has(name)) continue;
      used.set(name, macro);
      visit(macro.body);
    }
  };
  if (set.size > 0) for (const tex of equations) visit(tex);
  return [...used.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function definitionOf({ name, args, body }: Macro): string {
  return `\\newcommand{\\${name}}${args > 0 ? `[${args}]` : ""}{${body}}`;
}

export type ParsedMacro = Macro & { note: string };
export type ReadDefinitions = {
  macros: ParsedMacro[];
  /** Lines that were left out, and why. */
  skipped: { line: number; text: string; why: string }[];
};

type Found = { macro: Macro; end: number } | { why: string };

function readDefinition(text: string, at: number): Found {
  const rest = text.slice(at);
  const group = (from: number): { value: string; end: number } | null => {
    const start = from + /^\s*/.exec(text.slice(from))![0].length;
    const end = text[start] === "{" ? closeOfGroup(text, start, 2_000) : -1;
    // One line each: a definition may be written over several.
    return end === -1
      ? null
      : { value: text.slice(start + 1, end - 1).replace(/\s*\n\s*/g, " ").trim(), end };
  };
  const head =
    /^\\(?:(?:re)?newcommand|providecommand)\*?\s*(?:\{\s*\\([a-zA-Z]+)\s*\}|\\([a-zA-Z]+))\s*(?:\[([0-9])\])?\s*(\[)?/.exec(
      rest,
    );
  if (head) {
    if (head[4]) return { why: "Arguments with a default value are not supported." };
    const body = group(at + head[0].length);
    if (!body) return { why: "The definition has no closing }." };
    return {
      macro: { name: (head[1] ?? head[2])!, args: Number(head[3] ?? 0), body: body.value },
      end: body.end,
    };
  }
  const def = /^\\[gex]?def\s*\\([a-zA-Z]+)\s*([^{\n]*)/.exec(rest);
  if (def) {
    const params = def[2]!.trim();
    const args = params.length / 2;
    if (params !== "#1#2#3#4#5#6#7#8#9".slice(0, params.length) || args % 1 !== 0) {
      return { why: "Only plain arguments such as #1#2 can be read." };
    }
    const body = group(at + def[0].length);
    if (!body) return { why: "The definition has no closing }." };
    return { macro: { name: def[1]!, args, body: body.value }, end: body.end };
  }
  const operator = /^\\DeclareMathOperator(\*?)\s*(?:\{\s*\\([a-zA-Z]+)\s*\}|\\([a-zA-Z]+))/.exec(rest);
  if (operator) {
    const body = group(at + operator[0].length);
    if (!body) return { why: "The definition has no closing }." };
    return {
      macro: {
        name: (operator[2] ?? operator[3])!,
        args: 0,
        body: `\\operatorname${operator[1]}{${body.value}}`,
      },
      end: body.end,
    };
  }
  return { why: "This is not a \\newcommand, \\def or \\DeclareMathOperator line." };
}

/**
 * Reads the definitions out of pasted LaTeX. A comment at the end of a line
 * becomes the macro's note. The last definition of a name counts, as in LaTeX.
 */
export function readDefinitions(source: string): ReadDefinitions {
  const text = source.replace(/\r\n?/g, "\n");
  const macros = new Map<string, ParsedMacro>();
  const skipped: ReadDefinitions["skipped"] = [];
  let i = 0;
  let line = 1;
  const moveTo = (end: number) => {
    line += text.slice(i, end).split("\n").length - 1;
    i = end;
  };
  while (i < text.length) {
    const lineEnd = text.indexOf("\n", i) === -1 ? text.length : text.indexOf("\n", i);
    if (/\s/.test(text[i]!)) {
      moveTo(i + 1);
      continue;
    }
    if (text[i] === "%") {
      moveTo(lineEnd);
      continue;
    }
    const found = readDefinition(text, i);
    const why = "why" in found ? found.why : macroProblem(found.macro);
    if (why !== null) {
      skipped.push({ line, text: text.slice(i, lineEnd).trim(), why });
      moveTo("end" in found ? found.end : lineEnd);
      continue;
    }
    const { macro, end } = found as Extract<Found, { macro: Macro }>;
    const comment = /^[ \t]*%[ \t]*([^\n]*)/.exec(text.slice(end));
    macros.set(macro.name, { ...macro, note: comment?.[1]!.trim() ?? "" });
    moveTo(end + (comment?.[0].length ?? 0));
  }
  return { macros: [...macros.values()], skipped };
}

/*
 * Definitions kept in a note, for people who open it without the team. They
 * are comments, so every other reader of the note passes over them.
 */
const BLOCK_START = "% Macros used in this note (from the team library)";
const BLOCK_END = "% End of macros";

function findBlock(note: string): { from: number; to: number; inner: string } | null {
  const from = note.startsWith(BLOCK_START) ? 0 : note.indexOf(`\n${BLOCK_START}`) + 1;
  if (from === 0 && !note.startsWith(BLOCK_START)) return null;
  const end = note.indexOf(`\n${BLOCK_END}`, from);
  if (end === -1) return null;
  const to = end + 1 + BLOCK_END.length;
  return { from, to, inner: note.slice(from + BLOCK_START.length, end) };
}

export function macrosInNote(note: string): Macro[] {
  const block = findBlock(note);
  if (!block || block.inner.length > 100_000) return [];
  return readDefinitions(block.inner.replace(/^% ?/gm, "")).macros
    .slice(0, MACRO_LIMITS.count)
    .map(({ name, args, body }) => ({ name, args, body }));
}

/** The change that puts these definitions in the note, at its end or in the old place. */
export function writeMacrosEdit(
  note: string,
  macros: readonly Macro[],
): { from: number; to: number; insert: string } {
  const lines = [BLOCK_START, ...macros.map((m) => `% ${definitionOf(m)}`), BLOCK_END].join("\n");
  const block = findBlock(note);
  if (block) return { from: block.from, to: block.to, insert: lines };
  const gap = note === "" || note.endsWith("\n\n") ? "" : note.endsWith("\n") ? "\n" : "\n\n";
  return { from: note.length, to: note.length, insert: `${gap}${lines}\n` };
}

export function withoutMacroBlock(note: string): string {
  const block = findBlock(note);
  return block ? `${note.slice(0, block.from).trimEnd()}\n${note.slice(block.to).replace(/^\n/, "")}` : note;
}
