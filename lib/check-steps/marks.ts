import type { StepMark, StepResult } from "./derivation.ts";

/** Puts a small mark beside each checked line of the rendered preview. */

const GLYPH: Record<StepResult, string> = { holds: "=", differs: "≠", unknown: "?" };
const WRAP = ".katex-display-wrap";

/** Middle of each row of the equation, measured from the top of its wrapper. */
function rowMiddles(wrap: HTMLElement, rows: number): number[] {
  const top = wrap.getBoundingClientRect().top;
  const inner = (wrap.querySelector(".katex-html") ?? wrap).getBoundingClientRect();
  const even = Array.from(
    { length: rows },
    (_, i) => inner.top - top + (inner.height * (i + 0.5)) / rows,
  );
  const table = rows > 1 ? wrap.querySelector(".katex-html .mtable") : null;
  if (!table) return even;
  const columns = [...table.children]
    .map((column) => column.querySelector(".vlist"))
    .filter((v): v is HTMLElement => Boolean(v) && v!.children.length === rows);
  return even.map((fallback, i) => {
    const boxes = columns
      .map((c) => c.children[i]!.lastElementChild!.getBoundingClientRect())
      .filter((b) => b.width > 0 && b.height > 0);
    if (!boxes.length) return fallback;
    const low = Math.min(...boxes.map((b) => b.top));
    const high = Math.max(...boxes.map((b) => b.bottom));
    return (low + high) / 2 - top;
  });
}

export function clearStepMarks(preview: HTMLElement): void {
  preview.querySelectorAll(".vt-step-mark").forEach((el) => el.remove());
  preview.querySelectorAll(".vt-has-steps").forEach((el) => el.classList.remove("vt-has-steps"));
}

export function drawStepMarks(preview: HTMLElement, marks: StepMark[]): void {
  const wraps = [...preview.querySelectorAll<HTMLElement>(`:scope > ${WRAP}`)];
  const byWrap = new Map<HTMLElement, StepMark[]>();
  for (const mark of marks) {
    const wrap = wraps[mark.display];
    // The preview has moved on: the next check will catch up.
    if (!wrap || wrap.dataset.tex !== mark.tex) continue;
    byWrap.set(wrap, [...(byWrap.get(wrap) ?? []), mark]);
  }
  for (const wrap of wraps) {
    const wanted = byWrap.get(wrap) ?? [];
    const signature = JSON.stringify(wanted.map((m) => [m.row, m.result, m.words]));
    const old = [...wrap.querySelectorAll<HTMLElement>(":scope > .vt-step-mark")];
    if (old.length === wanted.length && wrap.dataset.steps === signature) continue;
    old.forEach((el) => el.remove());
    wrap.dataset.steps = signature;
    wrap.classList.toggle("vt-has-steps", wanted.length > 0);
    if (!wanted.length || wrap.querySelector(".math-error")) continue;
    const middles = rowMiddles(wrap, wanted[0]!.rows);
    for (const mark of wanted) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "vt-step-mark";
      el.dataset.result = mark.result;
      el.dataset.words = mark.words;
      el.setAttribute("aria-label", mark.rows > 1 ? `Line ${mark.row + 1}: ${mark.words}` : mark.words);
      el.textContent = GLYPH[mark.result];
      el.style.top = `${middles[mark.row]}px`;
      wrap.append(el);
    }
  }
}
