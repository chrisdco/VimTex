/**
 * A small TeX reader for "Check steps": turns a useful subset of school and
 * first-year maths into a tree that can be worked out at a point. No eval.
 *
 * Two levels of caution. `CantRead` is thrown for anything outside the subset.
 * `doubts` are recorded for things it can read but people write in more than
 * one way (`\sin x / 2`, `a \times b`): those may be said to hold, but the
 * checker never says that they do not.
 */

export class CantRead extends Error {}

export type Node =
  | { k: "num"; v: number }
  | { k: "var"; name: string }
  | { k: "add" | "sub" | "mul" | "div" | "pow"; a: Node; b: Node }
  | { k: "neg"; a: Node }
  | { k: "root"; a: Node; n: number }
  | { k: "log"; a: Node; base: Node | null }
  | { k: "fn"; name: string; a: Node };

export type Expr = {
  node: Node;
  vars: string[];
  doubts: string[];
  /** Has `\log` with no base, which people read as base e, 10 or 2. */
  bareLog: boolean;
  /** A number written with a decimal point: may be rounded. */
  decimal: boolean;
  /** Roots, logs and abs: the places where a sign or a solution gets lost. */
  branchy: boolean;
  /** Exactly one letter and nothing else. */
  lone: string | null;
};

/** Value and a bound on its rounding error. NaN means "undefined here". */
export type Val = { v: number; e: number };
export type Point = Record<string, number>;

const MAX_TOKENS = 220;
const MAX_DEPTH = 24;
const EPS = 2.3e-16;

const FUNCTIONS: Record<string, [(x: number) => number, (x: number) => number]> = {
  sin: [Math.sin, (x) => Math.cos(x)],
  cos: [Math.cos, (x) => Math.sin(x)],
  tan: [Math.tan, (x) => 1 / Math.cos(x) ** 2],
  sec: [(x) => 1 / Math.cos(x), (x) => 1 / Math.cos(x) ** 2],
  csc: [(x) => 1 / Math.sin(x), (x) => 1 / Math.sin(x) ** 2],
  cot: [(x) => 1 / Math.tan(x), (x) => 1 / Math.sin(x) ** 2],
  sinh: [Math.sinh, Math.cosh],
  cosh: [Math.cosh, Math.cosh],
  tanh: [Math.tanh, () => 1],
  arcsin: [Math.asin, (x) => 1 / Math.sqrt(1 - x * x)],
  arccos: [Math.acos, (x) => 1 / Math.sqrt(1 - x * x)],
  arctan: [Math.atan, () => 1],
  exp: [Math.exp, Math.exp],
  abs: [Math.abs, () => 1],
};
const CIRCULAR = new Set(["sin", "cos", "tan", "sec", "csc", "cot"]);
const INVERSE: Record<string, string> = {
  sin: "arcsin",
  cos: "arccos",
  tan: "arctan",
};
const GREEK = new Set(
  ("alpha beta gamma epsilon varepsilon zeta eta theta vartheta kappa lambda mu nu xi rho sigma tau " +
    "phi varphi chi psi omega Gamma Theta Lambda Phi Psi Omega").split(" "),
);
/** Letters that in front of a bracket nearly always name a function. */
const FUNCTION_LETTERS = new Set(
  "f g h u v y F G H L O P Q T W E phi varphi psi chi zeta Gamma Phi Psi".split(" "),
);
const TIMES = new Set(["\\cdot", "\\times", "*"]);
const DIVIDE = new Set(["/", "\\div"]);
const FRACTIONS = new Set(["\\frac", "\\dfrac", "\\tfrac"]);
const CLOSER: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const WORDS = /sin|cos|tan|log|ln|exp|max|min|lim|mod|gcd|sqrt|det/;

export function tokenize(tex: string): string[] {
  // Letters run together that spell a function name are not a product.
  const bare = tex.replace(/\\[a-zA-Z]+/g, " ");
  if (WORDS.test(bare) || /[a-zA-Z]{4,}/.test(bare)) {
    throw new CantRead("it contains a word");
  }
  const clean = tex
    .replace(/\\left\s*\\?\./g, " \\nothing ")
    .replace(/\\(left|right|[bB]igg?[lrm]?)(?![a-zA-Z])/g, " ")
    .replace(/\\(displaystyle|textstyle|quad|qquad|limits)(?![a-zA-Z])/g, " ")
    .replace(/\\[,;:! ]|~/g, " ")
    .replace(/\\([lr])vert(?![a-zA-Z])/g, "|")
    .replace(/−/g, "-")
    .replace(/[·⋅]/g, "\\cdot ")
    .replace(/×/g, "\\times ");
  const out: string[] = [];
  for (const [t] of clean.matchAll(/\s+|\\[a-zA-Z]+|\\.|\d+(?:\.\d+)?|\.\d+|./gu)) {
    if (t.trim()) out.push(t);
    if (out.length > MAX_TOKENS) throw new CantRead("it is too long");
  }
  while (/^[.,;]$/.test(out[out.length - 1] ?? "")) out.pop();
  return out;
}

function hasVar(n: Node): boolean {
  if (n.k === "num") return false;
  if (n.k === "var") return true;
  return hasVar(n.a) || ("b" in n && hasVar(n.b));
}

/** Literals big enough to be degrees, with no pi beside them. */
function looksLikeDegrees(n: Node): boolean {
  let big = false;
  let pi = false;
  const walk = (m: Node) => {
    if (m.k === "num") {
      if (m.v === Math.PI) pi = true;
      else if (m.v >= 10) big = true;
    } else if (m.k !== "var") {
      walk(m.a);
      if ("b" in m) walk(m.b);
    }
  };
  walk(n);
  if (pi) return false;
  return big || (!hasVar(n) && !(n.k === "num" && n.v === 0));
}

export function parseTex(tex: string): Expr {
  const tokens = tokenize(tex);
  const vars = new Set<string>();
  const doubts = new Set<string>();
  let bareLog = false;
  let decimal = false;
  let branchy = false;
  let depth = 0;
  let inAbs = false;
  let at = 0;

  const peek = (): string => tokens[at] ?? "";
  const cant = (why: string): never => {
    throw new CantRead(why);
  };
  const cantToken = (t: string): never =>
    cant(t ? `it does not read ${t}` : "it looks unfinished");
  const take = (want: string) => {
    if (peek() !== want) cantToken(peek());
    at += 1;
  };
  const fnName = (t: string) => {
    const n = t.slice(1);
    return t[0] === "\\" && (n in FUNCTIONS || n === "ln" || n === "log") && n !== "abs"
      ? n
      : "";
  };

  function sum(): Node {
    depth += 1;
    if (depth > MAX_DEPTH) cant("it is nested too deeply");
    let left = product();
    while (peek() === "+" || peek() === "-") {
      const k = tokens[at++] === "+" ? "add" : "sub";
      if (peek() === "+" || peek() === "-") cant("it has two signs in a row");
      left = { k, a: left, b: product() };
    }
    depth -= 1;
    return left;
  }

  function signed(): Node {
    if (peek() === "-" || peek() === "+") {
      const minus = tokens[at++] === "-";
      if (peek() === "-" || peek() === "+") cant("it has two signs in a row");
      const a = power();
      return minus ? { k: "neg", a } : a;
    }
    return power();
  }

  function startsFactor(): boolean {
    const t = peek();
    if (!t) return false;
    if (t === "|") return !inAbs;
    if (/^[a-zA-Z0-9.({[]/.test(t)) return true;
    return t[0] === "\\" && !TIMES.has(t) && !DIVIDE.has(t) && t !== "\\}";
  }

  function product(): Node {
    let left = signed();
    let divided = false;
    for (;;) {
      const t = peek();
      if (TIMES.has(t)) {
        at += 1;
        if (divided) doubts.add("a / b · c can be read in two ways");
        const b = signed();
        if (t === "\\times" && hasVar(left) && hasVar(b)) {
          doubts.add("× between letters may be a vector product");
        }
        left = { k: "mul", a: left, b };
      } else if (DIVIDE.has(t)) {
        at += 1;
        left = { k: "div", a: left, b: signed() };
        divided = true;
      } else if (startsFactor()) {
        if (divided) cant("a/bc can be read in two ways, so brackets would help");
        if (/^[\d.]/.test(t)) cant("a number follows another factor");
        if (FRACTIONS.has(t) && left.k === "num") {
          doubts.add("this may be a mixed number");
        }
        left = { k: "mul", a: left, b: power() };
      } else {
        return left;
      }
    }
  }

  function power(): Node {
    const start = at;
    const base = atom();
    if (peek() === "_") cantToken("_");
    if (peek() !== "^") return base;
    at += 1;
    if (peek() === "{" && tokens[at + 1] === "(") {
      cant("x^{(n)} often means a derivative");
    }
    const one = tokens.slice(at, at + 3).join("");
    if (peek() === "T" || one === "{T}") doubts.add("^T may mean a transpose");
    const b = argument();
    if (peek() === "^" || peek() === "_" || peek() === "'") cantToken(peek());
    const letter = (tokens[start] ?? "").replace("\\", "");
    if (peek() === "(" && FUNCTION_LETTERS.has(letter)) {
      cant(`${letter} looks like a function`);
    }
    if (b.k !== "num" || !Number.isInteger(b.v)) branchy = true;
    return { k: "pow", a: base, b };
  }

  /** What follows \frac, ^ or \sqrt: a {group}, or one character. */
  function argument(): Node {
    const t = peek();
    if (t === "{") return group();
    if (/^\d/.test(t) && t.length > 1) tokens.splice(at, 1, ...t);
    if (fnName(t) || t === "-" || t === "(" || t === "|") cantToken(t);
    if (/^\d/.test(peek())) return { k: "num", v: Number(tokens[at++]) };
    const node = atom(true);
    return node;
  }

  function group(): Node {
    const close = CLOSER[peek()]!;
    const outer = inAbs;
    inAbs = false;
    at += 1;
    const inner = sum();
    take(close);
    inAbs = outer;
    return inner;
  }

  function subscript(): string {
    if (peek() !== "_") return "";
    at += 1;
    if (peek() !== "{") {
      const t = tokens[at++] ?? "";
      if (!/^[a-zA-Z\d]/.test(t)) cantToken(t);
      if (/^\d\d/.test(t)) cant("a subscript of more than one digit needs braces");
      return `_${t}`;
    }
    at += 1;
    let name = "";
    while (peek() !== "}") {
      const t = tokens[at++] ?? "";
      if (!/^([a-zA-Z\d+\-]|\\[a-zA-Z]+$)/.test(t)) cantToken(t);
      name += t;
    }
    at += 1;
    if (!name) cant("a subscript is empty");
    return `_${name}`;
  }

  function call(name: string): Node {
    let base: Node | null = null;
    let raise: Node | null = null;
    if (name === "log" && peek() === "_") {
      at += 1;
      base = argument();
    }
    if (peek() === "^") {
      at += 1;
      const inverse = tokens.slice(at, at + 4).join("") === "{-1}";
      raise = argument();
      if (inverse) {
        if (!INVERSE[name]) cant(`\\${name}^{-1} can mean two things`);
        doubts.add("^{-1} on a function can mean two things");
        name = INVERSE[name]!;
        raise = null;
      }
    }
    if (name === "log" && peek() === "_") cantToken("_");
    let a: Node;
    const open = peek();
    if (open === "(" || open === "[" || open === "{" || open === "|") {
      a = open === "|" ? atom() : group();
      if (peek() === "^") {
        doubts.add("a power after a function's bracket can be read in two ways");
        at += 1;
        if (raise) cantToken("^");
        raise = argument();
      }
      if (startsFactor() && !fnName(peek()) && peek() !== "(") {
        doubts.add("it is not clear where a function's input ends");
      }
    } else {
      // \sin 2x takes the product up to the next sign, function or bracket.
      a = power();
      let letters = hasVar(a) ? 1 : 0;
      while (startsFactor() && !fnName(peek()) && !(peek() in CLOSER) && peek() !== "|") {
        if (/^[\d.]/.test(peek())) cant("a number follows another factor");
        const b = power();
        if (hasVar(b)) letters += 1;
        a = { k: "mul", a, b };
      }
      const next = peek();
      if (
        letters > 1 ||
        ((next in CLOSER || next === "|") && startsFactor()) ||
        ((TIMES.has(next) || DIVIDE.has(next)) && !fnName(tokens[at + 1] ?? ""))
      ) {
        doubts.add("it is not clear where a function's input ends");
      }
    }
    let node: Node;
    if (name === "ln" || name === "log") {
      branchy = true;
      if (name === "log" && !base) bareLog = true;
      node = {
        k: "log",
        a,
        base: name === "ln" ? { k: "num", v: Math.E } : base,
      };
    } else {
      if (name.startsWith("arc")) branchy = true;
      if (CIRCULAR.has(name) && looksLikeDegrees(a)) {
        doubts.add("the angle may be in degrees");
      }
      node = { k: "fn", name, a };
    }
    return raise ? { k: "pow", a: node, b: raise } : node;
  }

  function atom(single = false): Node {
    const t = peek();
    if (t === "|") {
      const outer = inAbs;
      inAbs = true;
      at += 1;
      const a = sum();
      take("|");
      inAbs = outer;
      branchy = true;
      if (/[A-Z]/.test(JSON.stringify(a).replace(/"k":"\w+"/g, ""))) {
        doubts.add("|A| may be a determinant or a size");
      }
      return { k: "fn", name: "abs", a };
    }
    if (t in CLOSER) return group();
    at += 1;
    if (/^[\d.]/.test(t)) {
      const v = Number(t);
      if (!Number.isFinite(v)) cantToken(t);
      if (t.includes(".")) decimal = true;
      return { k: "num", v };
    }
    if (FRACTIONS.has(t)) {
      // \frac{d}{dx}, \frac{d^2y}{dx^2}: a derivative, not a fraction.
      if (/^\{?d(\^|\}|[a-z\\]|$)/.test(tokens.slice(at, at + 3).join(""))) {
        cant("it looks like a derivative");
      }
      const a = argument();
      return { k: "div", a, b: argument() };
    }
    if (t === "\\sqrt") {
      branchy = true;
      let n = 2;
      if (peek() === "[") {
        const index = group();
        if (index.k !== "num" || !Number.isInteger(index.v) || index.v < 2) {
          cant("the root is not a whole number");
        } else n = index.v;
      }
      return { k: "root", a: argument(), n };
    }
    if (t === "\\boxed") return argument();
    if (t === "\\pi") return { k: "num", v: Math.PI };
    const fn = fnName(t);
    if (fn) return call(fn);
    const name = t.replace(/^\\/, "");
    if (/^[a-zA-Z]$/.test(t) || (t[0] === "\\" && GREEK.has(name))) {
      const full = name + subscript();
      if (peek() === "'" || peek() === "!") cantToken(peek());
      if (full === "d" && /^[a-zA-Z\\]/.test(peek()) && !TIMES.has(peek())) {
        cant("it looks like a derivative or an integral");
      }
      if (!single && (peek() === "(" || peek() === "[")) functionLike(name);
      if (full === "e") {
        if (peek() !== "^") doubts.add("e may be a letter here");
        return { k: "num", v: Math.E };
      }
      if (full === "i" || full === "j") doubts.add(`${full} may be the imaginary unit`);
      vars.add(full);
      if (vars.size > 8) cant("it has too many letters");
      return { k: "var", name: full };
    }
    return cantToken(t);
  }

  /** Refuse x(t), f(x+1), P(A), a_n(3); allow a(b+c), x(x+1). */
  function functionLike(name: string): void {
    let level = 0;
    let end = at;
    for (; end < tokens.length; end += 1) {
      if (tokens[end]! in CLOSER) level += 1;
      else if (/^[)\]}]$/.test(tokens[end]!)) level -= 1;
      if (level === 0) break;
    }
    const inside = tokens.slice(at + 1, end);
    if (
      FUNCTION_LETTERS.has(name) ||
      inside.length < 2 ||
      inside.includes(",") ||
      !inside.some((x) => x === "+" || x === "-")
    ) {
      cant(`${name}(…) looks like a function`);
    }
  }

  const node = sum();
  if (at < tokens.length) cantToken(peek());
  const list = [...vars].sort();
  if (list.length > 0 && list.every((v) => /^[A-Z]$/.test(v))) {
    const plain = !/[2-9]/.test(tokens.join(" "));
    if (plain) doubts.add("capital letters may be sets or matrices");
  }
  return {
    node,
    vars: list,
    doubts: [...doubts],
    bareLog,
    decimal,
    branchy,
    lone: node.k === "var" ? node.name : null,
  };
}

const UNDEFINED: Val = { v: NaN, e: 0 };
const ok = (v: number, e: number): Val =>
  Number.isFinite(v) && Number.isFinite(e) ? { v, e: e + EPS * Math.abs(v) } : UNDEFINED;

/** Work out a tree over the reals, carrying a bound on the rounding error. */
export function evaluate(n: Node, p: Point, logBase = Math.E): Val {
  if (n.k === "num") return { v: n.v, e: EPS * Math.abs(n.v) };
  if (n.k === "var") return { v: p[n.name] ?? NaN, e: 0 };
  const a = evaluate(n.a, p, logBase);
  if (Number.isNaN(a.v)) return UNDEFINED;
  switch (n.k) {
    case "neg":
      return { v: -a.v, e: a.e };
    case "root": {
      // An even root of something that is only zero by rounding is not safe.
      if (n.n % 2 === 0 ? a.v <= a.e * 4 && a.v !== 0 : false) return UNDEFINED;
      const v = Math.sign(a.v) * Math.abs(a.v) ** (1 / n.n);
      return a.v === 0 ? ok(0, a.e ** (1 / n.n)) : ok(v, Math.abs((v / a.v) * a.e));
    }
    case "log": {
      const base = n.base ? evaluate(n.base, p, logBase).v : logBase;
      if (!(a.v > 0) || !(base > 0) || Math.abs(base - 1) < 1e-6) return UNDEFINED;
      const scale = Math.log(base);
      return ok(Math.log(a.v) / scale, Math.abs(a.e / a.v / scale) + Math.abs(EPS / scale));
    }
    case "fn": {
      const [f, slope] = FUNCTIONS[n.name]!;
      const v = f(a.v);
      if (n.name === "exp" && v === 0) return UNDEFINED;
      return ok(v, Math.abs(slope(a.v)) * a.e + EPS);
    }
  }
  const b = evaluate(n.b, p, logBase);
  if (Number.isNaN(b.v)) return UNDEFINED;
  switch (n.k) {
    case "add":
      return ok(a.v + b.v, a.e + b.e);
    case "sub":
      return ok(a.v - b.v, a.e + b.e);
    case "mul":
      return ok(a.v * b.v, Math.abs(a.v) * b.e + Math.abs(b.v) * a.e);
    case "div":
      if (Math.abs(b.v) <= b.e * 1e4) return UNDEFINED;
      return ok(a.v / b.v, (a.e + Math.abs(a.v / b.v) * b.e) / Math.abs(b.v));
    case "pow": {
      if (Math.abs(a.v) <= a.e * 1e4 && b.v <= 0) return UNDEFINED;
      const v = a.v ** b.v;
      if (v === 0 && a.v !== 0) return UNDEFINED;
      const rel = a.v === 0 ? 0 : Math.abs((b.v * a.e) / a.v) + Math.abs(Math.log(Math.abs(a.v)) * b.e);
      return ok(v, Math.abs(v) * (rel + EPS * 4));
    }
  }
}
