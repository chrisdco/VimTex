import { PLAIN_WORDS, splitRows } from "../check-steps/rows.ts";
import { parseNote } from "../render-note.ts";
import { withSharedMacros } from "../shared-macros.ts";
import { follows, LINK_WORDS } from "./follows.ts";

/** Finds the derivations in a note that can be played one line at a time. */

export type CaptionPart = { text: string; math: boolean };
export type Step = {
  /** The line on its own, without alignment marks or side notes. */
  tex: string;
  caption: CaptionPart[];
  /** Where it sits in the note, to match it with the step checker. */
  display: number;
  row: number;
};
export type Derivation = {
  steps: Step[];
  /** The source it was made from: a different key means the note changed. */
  key: string;
};

const MAX_NOTE = 60_000;
const MAX_CAPTION = 240;

const PLAY_EVENT = "vimtex:play-steps";
export function playSteps(): void {
  window.dispatchEvent(new Event(PLAY_EVENT));
}
export function onPlaySteps(run: () => void): () => void {
  window.addEventListener(PLAY_EVENT, run);
  return () => window.removeEventListener(PLAY_EVENT, run);
}

/** Drops `&` that lines rows up, but keeps the ones inside a matrix. */
function dropAlignment(tex: string): string {
  let level = 0;
  return tex.replace(/\\begin(?=\{)|\\end(?=\{)|\\.|[{}&]/g, (t) => {
    if (t === "{" || t === "\\begin") level += 1;
    else if (t === "}" || t === "\\end") level -= 1;
    else if (t === "&" && level === 0) return " ";
    return t;
  });
}

const GAP = String.raw`(?:&|\\q?quad(?![a-zA-Z])|\\[,;:! ]|\s)*`;
const WORDS = String.raw`\\(?:text|mbox|textit|textrm|intertext|shortintertext)\{([^{}]*)\}`;
const FIRST_WORDS = new RegExp(`^${GAP}${WORDS}${GAP}`);
const LAST_WORDS = new RegExp(`${GAP}${WORDS}${GAP}$`);

/** Splits one row into its maths and the words written beside it. */
export function readStep(raw: string): { tex: string; words: string } {
  let tex = raw
    .replace(/\\(notag|nonumber|hline)(?![a-zA-Z])/g, " ")
    .replace(/\\(tag\*?|label)\{[^{}]*\}/g, " ");
  const before: string[] = [];
  const after: string[] = [];
  for (let m = tex.match(FIRST_WORDS); m; m = tex.match(FIRST_WORDS)) {
    before.push(m[1]!);
    tex = tex.slice(m[0].length);
  }
  for (let m = tex.match(LAST_WORDS); m; m = tex.match(LAST_WORDS)) {
    after.unshift(m[1]!);
    tex = tex.slice(0, m.index);
  }
  tex = dropAlignment(tex).replace(/\s+/g, " ").trim();
  const words = [...before, ...after].map((w) => w.trim()).filter(Boolean).join(" ");
  return { tex, words };
}

const tidy = (text: string) =>
  text
    .replace(/^\s*(?:#{1,6}|[-*>]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ");

const plain = (parts: CaptionPart[]) => parts.map((p) => p.text).join("");

/** The last paragraph above a derivation, if it is short enough to be a caption. */
function lead(parts: CaptionPart[]): CaptionPart[] {
  const out: CaptionPart[] = [];
  for (const part of [...parts].reverse()) {
    if (part.math) {
      out.unshift(part);
      continue;
    }
    const text = out.length ? part.text : part.text.trimEnd();
    const cut = text.lastIndexOf("\n");
    out.unshift({ text: text.slice(cut + 1), math: false });
    if (cut >= 0) break;
  }
  return out;
}

function caption(parts: CaptionPart[], words = ""): CaptionPart[] {
  const out = parts.map((p) => (p.math ? p : { ...p, text: tidy(p.text) }));
  if (words) out.push({ text: ` ${words}`, math: false });
  const all = plain(out);
  if (!/[\p{L}\p{N}]/u.test(all) || all.length > MAX_CAPTION) {
    return words && all.length > MAX_CAPTION ? [{ text: words, math: false }] : [];
  }
  out[0] = out[0]!.math ? out[0]! : { ...out[0]!, text: out[0]!.text.trimStart() };
  const end = out[out.length - 1]!;
  if (!end.math) out[out.length - 1] = { ...end, text: end.text.trimEnd() };
  return out.filter((p) => p.text);
}

/** Does this equation carry on from the one above, given the words between? */
function carriesOn(gap: string, above: string, tex: string): boolean {
  if (PLAIN_WORDS.test(gap)) return LINK_WORDS.test(gap) || follows(above, tex);
  if (/^\s*#/m.test(gap) || gap.trim().length > MAX_CAPTION) return false;
  if (/^(?:\\begin\{\w+\*?\})?[\s&]*=/.test(tex.trim())) return true;
  if (/\n\s*\n/.test(gap.trim() ? gap : "")) return false;
  // "Substituting for a gives", but not "Momentum is what we get to next".
  const [first = "", ...rest] = gap.match(/[a-z]+/gi) ?? [];
  return LINK_WORDS.test(first) || LINK_WORDS.test(rest.pop() ?? "") || follows(above, tex);
}

export function findDerivations(note: string): Derivation[] {
  if (note.length > MAX_NOTE) return [];
  const found: Derivation[] = [];
  let steps: Step[] = [];
  let key = "";
  let above = "";
  let gap: CaptionPart[] = [];
  let display = -1;
  // A block of separate formulas has rows, but none that follows another.
  let linked = false;
  const close = () => {
    if (steps.length > 1 && linked) found.push({ steps, key });
    steps = [];
    linked = false;
    key = "";
  };
  for (const seg of parseNote(note)) {
    if (seg.type === "text" || !seg.display) {
      gap.push({ text: seg.content, math: seg.type !== "text" });
      continue;
    }
    display += 1;
    const between = plain(gap);
    const rows = splitRows(seg.content);
    if (steps.length) {
      const first = rows.map((raw) => withSharedMacros(readStep(raw).tex)).find(Boolean) ?? "";
      if (carriesOn(between, above, first)) linked = true;
      else close();
    }
    let waiting = steps.length ? gap : lead(gap);
    key += `${steps.length ? between.trim() : ""}\u0000${seg.content.trim()}\u0000`;
    rows.forEach((raw, row) => {
      const { tex: written, words } = readStep(raw);
      // Written out, so that marking what is new can't split a macro from its argument.
      const tex = withSharedMacros(written);
      if (!tex) {
        // A row of words only belongs to the line under it.
        if (words) waiting = [...waiting, { text: ` ${words} `, math: false }];
        return;
      }
      if (row > 0 && steps.length) linked ||= LINK_WORDS.test(words) || follows(above, tex);
      // "= b" under "y = a" still speaks of y.
      above = /^=/.test(tex) ? `${above.split("=")[0]} ${tex}` : tex;
      steps.push({ tex, caption: caption(waiting, words), display, row });
      waiting = [];
    });
    gap = [];
  }
  close();
  return found;
}

let last = { note: "", has: false };
/** Asked on every redraw, so most notes are answered without reading them. */
export function hasSteps(note: string): boolean {
  if (last.note !== note) {
    const maybe = /\\\\|\\\][\s\S]*\\\[|\$\$[\s\S]*\$\$[\s\S]*\$\$|\\end\{/.test(note);
    last = { note, has: maybe && findDerivations(note).length > 0 };
  }
  return last.has;
}
