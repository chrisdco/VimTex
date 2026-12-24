/** Bold and italic on the way between VimTex, Markdown and LaTeX files. */

import { isProductBefore } from "./emphasis.ts";
import { emphasisIn } from "./render-note.ts";

const OPENS_AFTER = /^$|[\s([{"'“‘–—-]/;
const CLOSES_BEFORE = /^$|[\s)\]},.;:!?"'”’…–—-]/;

/**
 * `\textbf{x}` → `**x**` and `\emph{x}` → `*x*`, which Markdown apps can show.
 * Where stars would not be read back as the same words, the command stays.
 */
export function commandsToStars(text: string): string {
  const swaps: Array<{ from: number; to: number; stars: string }> = [];
  /** What the current mark sits inside. */
  let around: Array<{ kind: string; to: number }> = [];
  for (const { kind, from, bodyFrom, bodyTo, to, tex } of emphasisIn(text)) {
    around = around.filter((outer) => outer.to > from);
    const nested = around.some((outer) => outer.kind === kind);
    around.push({ kind, to });
    const stars = kind === "strong" ? "**" : "*";
    const body = text.slice(bodyFrom, bodyTo);
    if (
      !tex ||
      nested ||
      body.includes(stars) ||
      /^[\s*)\]},.;:!?]|[\s*([{\\]$/.test(body) ||
      !OPENS_AFTER.test(text[from - 1] ?? "") ||
      !CLOSES_BEFORE.test(text[to] ?? "") ||
      (kind === "em" && isProductBefore(text, from, body))
    ) {
      continue;
    }
    swaps.push({ from, to: bodyFrom, stars }, { from: bodyTo, to, stars });
  }
  let out = "";
  let at = 0;
  for (const swap of swaps.sort((a, b) => a.from - b.from)) {
    out += text.slice(at, swap.from) + swap.stars;
    at = swap.to;
  }
  return out + text.slice(at);
}

/** Stars in a LaTeX file are only stars: `\*` keeps a note from reading them. */
export function escapeStars(text: string): string {
  let out = text;
  // `*a **b* c**`: with the first pair gone, what is left can make another.
  for (let round = 0; round < 5; round += 1) {
    const stars = new Set<number>();
    for (const { from, bodyFrom, bodyTo, to, tex } of emphasisIn(out)) {
      if (tex) continue;
      for (let i = from; i < bodyFrom; i += 1) stars.add(i);
      for (let i = bodyTo; i < to; i += 1) stars.add(i);
    }
    if (stars.size === 0) break;
    out = out.replace(/\*/g, (star, i: number) => (stars.has(i) ? `\\${star}` : star));
  }
  return out;
}
