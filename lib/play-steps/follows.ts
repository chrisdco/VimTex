/**
 * Does one line of maths look like it comes from the line above? Two formulas
 * that only share a letter (F = ma, p = mv) do not. When unsure, the answer is no.
 */

const RELATION = /=|[<>≤≥≈]|\\(?:leq?|geq?|lt|gt|approx|equiv|sim|to|propto)(?![a-zA-Z])/;
const CARRIES = new RegExp(
  String.raw`^(?:\\begin\{\w+\*?\}|\\q?quad(?![a-zA-Z])|\\[,;:! ]|[\s&{}])*(?:[+\-]|${RELATION.source}|\\(?:Rightarrow|implies|iff|Leftrightarrow|Longrightarrow|therefore|cdot|times|pm)(?![a-zA-Z]))`,
);

/** Words that say the next line follows: "so", "Substituting gives". */
export const LINK_WORDS =
  /\b(?:so|then|hence|thus|therefore|gives?|giving|get|means|becomes?|expand\w*|simplif\w*|factor\w*|collect\w*|rearrang\w*|cancel\w*|multiply\w*|divid\w*|add(?:ing)?|subtract\w*|tidy\w*|substitut\w*|differentiat\w*|integrat\w*|solv(?:e|ing))\b/i;

const SPACE = /\\q?quad(?![a-zA-Z])|\\[,;:! ]|\\(?:left|right|displaystyle)(?![a-zA-Z])|[\s&]/g;
const bare = (tex: string) => tex.replace(SPACE, "").replace(/[.,;]$/, "");

export const letters = (tex: string) =>
  new Set(
    tex
      .replace(/\\(?:begin|end)\{[^}]*\}|\\(?:text\w*|mbox|operatorname)\{[^{}]*\}/g, " ")
      .match(/\\(?:alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|nu|rho|sigma|tau|phi|varphi|omega|Omega|Phi|Psi|psi)(?![a-zA-Z])|(?<![a-zA-Z\\])[a-zA-Z]+/g)
      ?.flatMap((w) => (w[0] === "\\" ? [w] : [...w])) ?? [],
  );

/** The pieces between + and - signs that are not inside brackets. */
function terms(side: string): string[] {
  const out = [""];
  let level = 0;
  for (const c of side) {
    if ("({[".includes(c)) level += 1;
    else if (")}]".includes(c)) level -= 1;
    if (level === 0 && (c === "+" || c === "-")) out.push("");
    else out[out.length - 1] += c;
  }
  return out.filter((t) => /[a-zA-Z]/.test(t));
}

/** x + y = 5 and 2x - y = 1 have the same shape: two equations, not two steps. */
const shape = (sides: string[]) =>
  sides.join("=").replace(/\d+(?:\.\d+)?/g, "").replace(/\+|-|\\pm/g, "~").replace(/=~/g, "=").replace(/^~/, "");

const OPERATOR = /^(?:\\frac\{d\}\{d\w\}|\\int|\\sum|\\lim)/;

export function follows(above: string, now: string): boolean {
  if (CARRIES.test(now)) return true;
  const [old, next] = [letters(above), letters(now)];
  const common = [...next].filter((l) => old.has(l));
  const [a, b] = [above, now].map((t) => bare(t).split(RELATION));
  if (a!.length < 2 || b!.length < 2) return common.length > 0 && common.length === next.size;
  const [left, right] = [b![0]!, b![b!.length - 1]!];
  const unprimed = (s: string) => s.replace(/'/g, "");
  if (unprimed(a![0]!) === unprimed(left)) {
    // y = A, then y = B. F = ma, then F = kx are two laws.
    const [was, is] = [letters(a!.slice(1).join(" ")), letters(right)];
    return !is.size || !was.size || [...is].some((l) => was.has(l));
  }
  // One letter worked out: x = 2, or r = \sqrt{A/\pi}.
  if (/^\\?[a-zA-Z]+(?:_(?:\w|\{\w+\}))?$/.test(left) && letters(left).size === 1 && common.includes([...letters(left)][0]!)) return true;
  if (!next.size || common.length !== next.size) return false;
  if (a!.join("=") === b!.join("=")) return true;
  if (OPERATOR.test(a![0]!) && OPERATOR.test(left)) return false;
  if (shape(a!) === shape(b!)) return false;
  if (a!.some((s) => b!.includes(s))) return true;
  const kept = new Set(a!.flatMap(terms));
  return b!.flatMap(terms).some((t) => kept.has(t));
}
