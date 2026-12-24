/**
 * A small calculator for TeX. It reads simple expressions (fractions, roots,
 * powers, sin/cos/tan/sec/ln/exp, implied multiplication) and works out their
 * value, so two answers written differently can be compared by number.
 *
 * It refuses anything it is not sure about by throwing UnsupportedTex. The
 * graders turn that into "check by hand", never into a pass or a fail.
 */
export class UnsupportedTex extends Error {}

const FUNCTIONS = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sec: (x) => 1 / Math.cos(x),
  csc: (x) => 1 / Math.sin(x),
  cot: (x) => 1 / Math.tan(x),
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  ln: Math.log,
  exp: Math.exp,
};
const INVERSE = { sin: Math.asin, cos: Math.acos, tan: Math.atan };
const GREEK =
  /^(alpha|beta|gamma|delta|epsilon|varepsilon|theta|vartheta|lambda|mu|nu|rho|sigma|tau|phi|varphi|omega)$/;
const TIMES = new Set(["\\cdot", "\\times", "*"]);
const DIVIDE = new Set(["/", "\\div"]);
const FRACTIONS = new Set(["\\frac", "\\dfrac", "\\tfrac"]);
const CLOSER = { "(": ")", "[": "]", "{": "}" };

function tokenize(tex) {
  const clean = tex
    .replace(/\\left(?![a-zA-Z])|\\right(?![a-zA-Z])|\\[bB]igg?[lr]?(?![a-zA-Z])/g, "")
    .replace(/\\(displaystyle|quad|qquad)(?![a-zA-Z])/g, " ")
    .replace(/\\[,;:! ]/g, " ")
    .replace(/&/g, " ")
    .replace(/−/g, "-");
  const tokens = [];
  const pattern = /\s+|\\[a-zA-Z]+|\\\\|\\.|\d+(?:\.\d+)?|\.\d+|./gsu;
  for (const [token] of clean.matchAll(pattern)) {
    if (token.trim() && token !== "\\\\") tokens.push(token);
  }
  // A full stop or comma that ends the sentence is not maths.
  while (/^[.,;]$/.test(tokens.at(-1) ?? "")) tokens.pop();
  return tokens;
}

/** Turn TeX into a function from {x: 1.2, …} to a number. */
export function compileTex(tex) {
  const tokens = tokenize(tex);
  const vars = new Set();
  let at = 0;
  const peek = () => tokens[at];
  const unsupported = (what) => {
    throw new UnsupportedTex(`cannot work out "${what}" in: ${tex.trim()}`);
  };
  const take = (expected) => {
    if (tokens[at] !== expected) unsupported(tokens[at] ?? "end of text");
    at += 1;
  };

  function sum() {
    let left = product();
    while (peek() === "+" || peek() === "-") {
      const op = tokens[at++];
      const a = left;
      const b = product();
      left = op === "+" ? (v) => a(v) + b(v) : (v) => a(v) - b(v);
    }
    return left;
  }

  function signed() {
    if (peek() === "-") {
      at += 1;
      const inner = signed();
      return (v) => -inner(v);
    }
    if (peek() === "+") {
      at += 1;
      return signed();
    }
    return power();
  }

  function startsFactor() {
    const token = peek();
    if (token === undefined) return false;
    return /^[a-zA-Z0-9.({[]/.test(token) ||
      (token.startsWith("\\") && !TIMES.has(token) && !DIVIDE.has(token) && token !== "\\}");
  }

  function product() {
    let left = signed();
    let divided = false;
    for (;;) {
      const token = peek();
      const a = left;
      if (TIMES.has(token)) {
        at += 1;
        const b = signed();
        left = (v) => a(v) * b(v);
        divided = false;
      } else if (DIVIDE.has(token)) {
        at += 1;
        const b = signed();
        left = (v) => a(v) / b(v);
        divided = true;
      } else if (startsFactor()) {
        // 1/2x can mean (1/2)x or 1/(2x). Do not guess.
        if (divided) unsupported("a/bc without brackets");
        const b = power();
        left = (v) => a(v) * b(v);
      } else {
        return left;
      }
    }
  }

  function power() {
    const base = atom();
    if (peek() !== "^") return base;
    at += 1;
    const exponent = argument();
    if (peek() === "^") unsupported("double power");
    return (v) => base(v) ** exponent(v);
  }

  /** What follows \frac, ^ or \sqrt: a {group} or one single character. */
  function argument() {
    if (peek() === "{") return group();
    const token = peek() ?? "";
    if (/^\d/.test(token) && token.length > 1) {
      if (token.includes(".")) unsupported(token);
      tokens.splice(at, 1, token[0], token.slice(1));
    }
    if (FUNCTIONS[token.slice(1)] || token === "-") unsupported(token);
    return atom();
  }

  function group() {
    const close = CLOSER[peek()];
    at += 1;
    const inner = sum();
    take(close);
    return inner;
  }

  function subscript() {
    if (peek() !== "_") return "";
    at += 1;
    if (peek() !== "{") return `_${tokens[at++]}`;
    let name = "_";
    at += 1;
    while (peek() !== "}" && at < tokens.length) name += tokens[at++];
    take("}");
    return name;
  }

  function callFunction(name) {
    let fn = FUNCTIONS[name];
    let raise = null;
    if (peek() === "^") {
      at += 1;
      const inverse = tokens.slice(at, at + 4).join("") === "{-1}";
      raise = argument();
      if (inverse) {
        fn = INVERSE[name] ?? unsupported(`\\${name}^{-1}`);
        raise = null;
      }
    }
    let input;
    if (peek() in CLOSER) {
      input = group();
      if (peek() === "^") unsupported(`\\${name}(…)^…`);
    } else {
      // \sin 2x takes the whole product, up to the next + - or function.
      input = power();
      while (startsFactor() && !FUNCTIONS[peek().slice(1)] && !(peek() in CLOSER)) {
        const a = input;
        const b = power();
        input = (v) => a(v) * b(v);
      }
    }
    return raise ? (v) => fn(input(v)) ** raise(v) : (v) => fn(input(v));
  }

  function atom() {
    const token = peek();
    if (token === undefined) unsupported("end of text");
    if (token in CLOSER) return group();
    at += 1;
    if (/^[\d.]/.test(token)) {
      const value = Number(token);
      if (!Number.isFinite(value)) unsupported(token);
      return () => value;
    }
    if (FRACTIONS.has(token)) {
      const top = argument();
      const bottom = argument();
      return (v) => top(v) / bottom(v);
    }
    if (token === "\\sqrt") {
      let root = () => 2;
      if (peek() === "[") root = group();
      const inner = argument();
      return (v) => inner(v) ** (1 / root(v));
    }
    if (token === "\\boxed" || token === "\\mathrm") return argument();
    if (token === "\\pi") return () => Math.PI;
    const name = token.replace(/^\\/, "");
    if (token.startsWith("\\") && FUNCTIONS[name]) return callFunction(name);
    if (/^[a-zA-Z]$/.test(token) || (token.startsWith("\\") && GREEK.test(name))) {
      const full = name + subscript();
      if (full === "e") return () => Math.E;
      if (/^[fgh]$/.test(full) && peek() === "(") unsupported(`${full}(…)`);
      vars.add(full);
      return (v) => v[full];
    }
    return unsupported(token);
  }

  const run = sum();
  if (at < tokens.length) unsupported(tokens[at]);
  return { vars: [...vars], run };
}

const short = (value) => String(Number(value.toFixed(4)));

/** Fixed, unremarkable points: the same on every run, never 0, 1 or whole. */
const POINTS = [0.37, 0.83, 1.29, 1.71, 2.43, 3.17, 0.59];

/**
 * Compare two expressions by value.
 * Returns { same, why }. Throws UnsupportedTex when it cannot decide.
 */
export function sameValue(actualTex, expectedTex) {
  const actual = compileTex(actualTex);
  const expected = compileTex(expectedTex);
  const names = [...new Set([...actual.vars, ...expected.vars])].sort();
  let used = 0;
  for (let round = 0; round < POINTS.length; round += 1) {
    const values = {};
    names.forEach((name, i) => {
      values[name] = POINTS[(round + i * 2) % POINTS.length] + i * 0.113;
    });
    const want = expected.run(values);
    const got = actual.run(values);
    if (!Number.isFinite(want) || !Number.isFinite(got)) continue;
    used += 1;
    if (Math.abs(got - want) > 1e-8 * Math.max(1, Math.abs(want), Math.abs(got))) {
      const where = names.map((n) => `${n}=${values[n].toFixed(2)}`).join(", ");
      return {
        same: false,
        why: `${actualTex.trim()} is ${short(got)}, expected ${short(want)}${where ? ` at ${where}` : ""}`,
      };
    }
  }
  if (used < 3) throw new UnsupportedTex(`too few usable points for: ${actualTex.trim()}`);
  return { same: true, why: "" };
}

/** Cells of the last matrix in the text, as TeX strings, or null. */
export function lastMatrix(tex) {
  const all = [
    ...tex.matchAll(/\\begin\{([pbvBV]?matrix)\}([\s\S]*?)\\end\{\1\}/g),
  ];
  const body = all.at(-1)?.[2];
  if (body === undefined) return null;
  return body
    .trim()
    .replace(/\\\\\s*(\[[^\]]*\])?\s*$/, "")
    .split(/\\\\(?:\[[^\]]*\])?/)
    .map((row) => row.split("&").map((cell) => cell.trim()));
}
