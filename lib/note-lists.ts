/**
 * Simple lists: lines that start with `- ` or `1. `. The rules are in
 * docs/FORMAT.md §2.2. One level only; the source stays as it was typed.
 */

// `- - -` is a rule drawn by hand, not an item.
const MARKER = /^(?:- (?!(?:- ?)+$)|(\d{1,3})\. )(?=\S)/;
const ANY_ITEM = /^(?:- |\d{1,3}\. )\S/m;

export type ListItem = {
  /** What the line starts with, not part of its words. */
  marker: string;
  /** The number of a numbered item, else null. */
  number: number | null;
};

/** The marker a line starts with, or "". What follows it is a line of its own. */
export function listMarkerOf(line: string): string {
  return MARKER.exec(line)?.[0] ?? "";
}

/** The list items of a note, by the offset their line starts at. */
export function findListItems(
  text: string,
  skip: readonly { from: number; to: number }[],
): ReadonlyMap<number, ListItem> {
  const items = new Map<number, ListItem>();
  if (!ANY_ITEM.test(text)) return items;
  let s = 0;
  let at = 0;
  let before: "blank" | "text" | "bullet" | "number" = "blank";
  for (const line of text.split("\n")) {
    while (s < skip.length && skip[s]!.to <= at) s += 1;
    const inside = skip[s] !== undefined && skip[s]!.from < at;
    const match = inside ? null : MARKER.exec(line);
    // "the answer is" / "42. Then": only `1.` starts a list below a sentence.
    const starts = match && (!match[1] || match[1] === "1" || before !== "text");
    if (match && starts) {
      const number = match[1] ? Number(match[1]) : null;
      items.set(at, { marker: match[0], number });
      before = number === null ? "bullet" : "number";
    } else if (!line.trim()) before = "blank";
    // An indented line carries its item on.
    else if (!/^ {2}/.test(line) || before === "blank") before = "text";
    at += line.length + 1;
  }
  return items;
}

const TEX_LIST =
  /^[ \t]*\\begin\{(itemize|enumerate)\}[ \t]*\n(?:[ \t]*\\setcounter\{enumi\}\{(\d+)\}[ \t]*\n)?((?:(?!\\(?:begin|end)\{(?:itemize|enumerate)\})[\s\S])*?)^[ \t]*\\end\{\1\}[ \t]*$/gm;

const LIST_EDGE = /\\(?:begin|(end))\{(?:itemize|enumerate|description)\}/g;

/** Plain LaTeX lists as `- ` and `1. ` lines; anything else stays LaTeX. */
export function texListsToLines(text: string): string {
  let depth = 0;
  let seen = 0;
  return text.replace(TEX_LIST, (whole, kind: string, start: string | undefined, body: string, at: number) => {
    // A list inside another one stays with it.
    for (const [, end] of text.slice(seen, at).matchAll(LIST_EDGE)) depth += end ? -1 : 1;
    seen = at + whole.length;
    if (depth > 0) return whole;
    const [before, ...items] = body.split(/^[ \t]*\\item(?![a-zA-Z])/m);
    if (before!.trim() || items.length === 0) return whole;
    const lines: string[] = [];
    for (const [i, item] of items.entries()) {
      const [first, ...rest] = item.trim().split("\n");
      const odd = !first || /^[ \t]*\[|^%/.test(first) || rest.some((line) => !line.trim());
      if (odd || /\\item(?![a-zA-Z])/.test(item)) return whole;
      const marker = kind === "itemize" ? "- " : `${Number(start ?? 0) + i + 1}. `;
      lines.push(marker + first!.replace(/^\{\[\}/, "["), ...rest.map((line) => `  ${line.trim()}`));
    }
    return lines.join("\n");
  });
}
