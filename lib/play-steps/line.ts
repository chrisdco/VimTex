/** Works on one line of maths: what is new in it, and how to say it. */

/** One piece of a line that must stay whole: `x^2`, `\frac{a}{b}`, `(x+1)^2`. */
export type Unit = string;

const OPEN: Record<string, string> = { "(": ")", "[": "]" };

/** Commands that dress up what is in their braces. */
const DRESS = String.raw`\\(?:over(?:line|brace|rightarrow|leftarrow)|under(?:line|brace)|wide(?:hat|tilde)|bar|hat|vec|tilde|check|breve|acute|grave|d{0,3}dot|boxed|bm|boldsymbol|pmb|math(?:bf|it|rm|sf|bb|cal|scr|frak|tt|ring))`;
const TAKES_ONE = new RegExp(String.raw`^(?:${DRESS}|\\(?:sqrt|text\w*|math\w+|operatorname|mbox|b?x?cancel))$`);

/** Splits TeX into whole pieces. Null when it does not balance. */
export function splitUnits(tex: string): Unit[] | null {
  let at = 0;
  const blank = () => {
    while (/\s/.test(tex[at] ?? "")) at += 1;
  };
  const until = (open: RegExp, close: RegExp): boolean => {
    let level = 0;
    const next = new RegExp(`${open.source}|${close.source}|\\\\.`, "g");
    next.lastIndex = at;
    for (let m = next.exec(tex); m; m = next.exec(tex)) {
      if (open.test(m[0])) level += 1;
      else if (close.test(m[0])) level -= 1;
      if (level === 0) {
        at = m.index + m[0].length;
        return true;
      }
    }
    return false;
  };
  const atom = (): boolean => {
    blank();
    const rest = tex.slice(at);
    if (!rest) return false;
    if (/^\\left(?![a-zA-Z])/.test(rest)) {
      if (!until(/\\left(?![a-zA-Z])/, /\\right(?![a-zA-Z])/)) return false;
      const end = /^\s*(?:\\[a-zA-Z]+|\\.|.)/.exec(tex.slice(at));
      at += end?.[0].length ?? 0;
      return Boolean(end);
    }
    if (rest.startsWith("\\begin{")) return until(/\\begin\{/, /\\end\{/) && (at = tex.indexOf("}", at) + 1) > 0;
    if (rest[0] === "{") return until(/\{/, /\}/);
    const command = /^\\(?:[a-zA-Z]+|.)/.exec(rest)?.[0];
    if (command) {
      at += command.length;
      const takes = /^\\[dt]?(?:frac|binom)$/.test(command) ? 2
        : TAKES_ONE.test(command) ? 1 : 0;
      blank();
      if (command === "\\sqrt" && tex[at] === "[") {
        const end = tex.indexOf("]", at);
        if (end < 0) return false;
        at = end + 1;
      }
      for (let i = 0; i < takes; i += 1) if (!atom()) return false;
      return true;
    }
    const close = OPEN[rest[0]!];
    if (close) {
      at += 1;
      for (blank(); at < tex.length; blank()) {
        if (tex[at] === close) {
          at += 1;
          return true;
        }
        if (!atom()) return false;
      }
      return false;
    }
    if (/^[})\]&]/.test(rest)) return false;
    at += /^\d+(?:\.\d+)?/.exec(rest)?.[0].length ?? 1;
    return true;
  };
  const units: Unit[] = [];
  for (blank(); at < tex.length; blank()) {
    const from = at;
    if (!atom()) return null;
    for (;;) {
      const end = at;
      blank();
      if (tex[at] === "'") at += 1;
      else if (tex[at] === "^" || tex[at] === "_") {
        at += 1;
        if (!atom()) return null;
      } else {
        at = end;
        break;
      }
    }
    units.push(tex.slice(from, at).trim());
  }
  return units;
}

/** Marks new maths. The stylesheet swaps this for a colour that suits the theme. */
export const MARK_COLOR = "#0a0b0c";

const same = (a: Unit, b: Unit) => a.replace(/\s/g, "") === b.replace(/\s/g, "");
const isOperand = (u: Unit) => /[a-zA-Z0-9]/.test(u) && !/^\\(?:cdot|times|div|pm|mp|quad|qquad|left|right)$/.test(u);
/** These act on everything around them, so a piece cannot be coloured alone. */
const REACHES_OUT = /\\(?:over|atop|choose|above|color|displaystyle|textstyle|limits|nolimits|big|bigg|Big|Bigg)[lr]?(?![a-zA-Z])/;

function sidesOf(units: Unit[]): Unit[][] {
  const sides: Unit[][] = [[]];
  for (const u of units) {
    if (u === "=") sides.push([]);
    else sides[sides.length - 1]!.push(u);
  }
  return sides;
}

type Marked = { tex: string; shared: number; changed: number };
const dressed = (u: Unit) => new RegExp(String.raw`^(${DRESS})\s*\{([\s\S]*)\}((?:[_^'][\s\S]*)?)$`).exec(u);

/** `\overline{x+1}` to `\overline{x+2}`: only the 2 is new. */
function markInside(before: Unit, now: Unit): Marked | null {
  const [a, b] = [dressed(before), dressed(now)];
  if (!a || !b || a[1] !== b[1] || !same(a[3]!, b[3]!)) return null;
  const [old, next] = [splitUnits(a[2]!), splitUnits(b[2]!)];
  if (!old || !next) return null;
  const inner = markSide(old, next);
  return inner.shared ? { ...inner, tex: `${b[1]}{${inner.tex}}${b[3]}` } : null;
}

function markSide(from: Unit[], side: Unit[]): Marked {
  let head = 0;
  while (head < side.length && head < from.length && same(side[head]!, from[head]!)) head += 1;
  let tail = 0;
  while (
    tail < Math.min(side.length, from.length) - head &&
    same(side[side.length - 1 - tail]!, from[from.length - 1 - tail]!)
  ) tail += 1;
  const end = side.length - tail;
  const middle = side.slice(head, end);
  const inner = middle.length === 1 && from.length === side.length ? markInside(from[head]!, middle[0]!) : null;
  const tex = [
    ...side.slice(0, head),
    ...(middle.length ? [inner?.tex ?? `\\textcolor{${MARK_COLOR}}{${middle.join(" ")}}`] : []),
    ...side.slice(end),
  ].join(" ");
  return {
    tex,
    shared: [...side.slice(0, head), ...side.slice(end)].filter(isOperand).length + (inner?.shared ?? 0),
    changed: inner?.changed ?? middle.filter(isOperand).length,
  };
}

/** The line with its new part marked, or null when that cannot be told. */
export function markChange(before: string, now: string): string | null {
  if (REACHES_OUT.test(before + now)) return null;
  const [a, b] = [splitUnits(before), splitUnits(now)];
  if (!a || !b) return null;
  const [old, next] = [sidesOf(a), sidesOf(b)];
  if (next.length > 2 || old.length > 2) return null;
  let shared = 0;
  let changed = 0;
  const written = next.map((side, i) => {
    if (!side.length) return "";
    // "= b" under "y = a" rewrites the right side.
    const from = next.length === 2 && old.length === 2 ? old[i]! : old[old.length - 1]!;
    const marked = markSide(from, side);
    shared += marked.shared;
    changed += marked.changed;
    return marked.tex;
  });
  // Nothing kept means a new line, not a changed one.
  if (!shared || !changed) return null;
  return written.join(" = ");
}

const SAY: Record<string, string> = {
  "+": "plus", "-": "minus", "=": "equals", "/": "over", "*": "times", "<": "is less than", ">": "is more than",
  "\\cdot": "times", "\\times": "times", "\\div": "divided by", "\\pm": "plus or minus",
  "\\le": "is at most", "\\leq": "is at most", "\\ge": "is at least", "\\geq": "is at least",
  "\\ne": "is not equal to", "\\neq": "is not equal to", "\\approx": "is about",
  "\\Rightarrow": "so", "\\implies": "so", "\\therefore": "so", "\\infty": "infinity",
  "\\sin": "sine", "\\cos": "cosine", "\\tan": "tan", "\\ln": "natural log", "\\log": "log",
};
for (const g of "alpha beta gamma delta epsilon theta lambda mu pi rho sigma tau phi omega Delta".split(" ")) {
  SAY[`\\${g}`] = g.toLowerCase();
}
const SILENT = /^(?:\\(?:q?quad|[,;:! ])|[.,])$/;

const GROUP = /^\{([\s\S]*)\}$/;
const inside = (u: Unit) => GROUP.exec(u)?.[1] ?? u;

function sayUnit(unit: Unit): string | null {
  const known = SAY[unit];
  if (known) return known;
  if (/^(?:[a-zA-Z]|\d+(?:\.\d+)?)$/.test(unit)) return unit;
  if (GROUP.test(unit)) return sayMaths(inside(unit));
  // A power belongs to the piece just before it.
  const power = /^([\s\S]+?)\s*\^\s*(\{[^{}]*\}|[a-zA-Z0-9])$/.exec(unit);
  if (power && splitUnits(power[1]!)?.length === 1) {
    const base = sayUnit(power[1]!);
    const by = inside(power[2]!).trim();
    if (!base || /^\\(?:sin|cos|tan|ln|log)$/.test(power[1]!)) return null;
    if (by === "2") return `${base} squared`;
    if (by === "3") return `${base} cubed`;
    const said = sayMaths(by);
    return said && `${base} to the power ${said}`;
  }
  const root = /^\\sqrt\s*(\{[\s\S]*\}|\w)$/.exec(unit);
  if (root) {
    const said = sayMaths(inside(root[1]!));
    return said && `the square root of ${said}`;
  }
  const frac = /^\\[dt]?frac/.exec(unit);
  if (frac) {
    const parts = splitUnits(unit.slice(frac[0].length));
    if (parts?.length !== 2) return null;
    const [top, bottom] = parts.map((p) => sayMaths(inside(p)));
    if (!top || !bottom) return null;
    return `${top}${/ /.test(top) ? "," : ""} over ${bottom}${/ /.test(bottom) ? "," : ""}`;
  }
  const bracket = /^(?:\\left\s*)?\(([\s\S]*?)(?:\\right\s*)?\)$/.exec(unit);
  if (bracket) {
    const said = sayMaths(bracket[1]!);
    return said && `open bracket ${said} close bracket`;
  }
  return null;
}

/** A simple spoken form, or null when a voice would make a mess of it. */
export function sayMaths(tex: string): string | null {
  const units = splitUnits(tex);
  if (!units?.length) return null;
  const said: string[] = [];
  for (const unit of units) {
    if (SILENT.test(unit)) continue;
    const words = sayUnit(unit);
    if (!words) return null;
    said.push(words);
  }
  const text = said.join(" ").replace(/,$/, "");
  return text && text.length <= 300 ? text : null;
}

/** How long a line stays up on its own, at normal speed. */
export function holdMs(tex: string, words: string): number {
  const pieces = splitUnits(tex)?.length ?? tex.length / 3;
  return Math.min(14_000, 2200 + pieces * 220 + tex.length * 25 + words.length * 45);
}
