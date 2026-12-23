import * as Y from "yjs";
import { diffLines } from "./text-diff.ts";

type Hunk = { from: number; to: number; insert: string };

/** True when `index` would cut a surrogate pair (an emoji) in half. */
function splitsPair(text: string, index: number): boolean {
  return /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(index - 1, index + 1));
}

/** Drop the start and end that both sides share. */
function trimHunk(before: string, after: string, offset: number): Hunk {
  const max = Math.min(before.length, after.length);
  let start = 0;
  while (start < max && before[start] === after[start]) start += 1;
  if (splitsPair(before, start) || splitsPair(after, start)) start -= 1;
  let end = 0;
  while (
    end < max - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  if (
    splitsPair(before, before.length - end) ||
    splitsPair(after, after.length - end)
  ) {
    end -= 1;
  }
  return {
    from: offset + start,
    to: offset + before.length - end,
    insert: after.slice(start, after.length - end),
  };
}

/** Changed ranges of `before`, in order, that turn it into `after`. */
function textHunks(before: string, after: string): Hunk[] {
  const outer = trimHunk(before, after, 0);
  // Widen to whole lines so the line diff compares like with like.
  const lineStart =
    outer.from === 0 ? 0 : before.lastIndexOf("\n", outer.from - 1) + 1;
  const nextBreak = before.indexOf("\n", outer.to);
  const lineEnd = nextBreak === -1 ? before.length : nextBreak;
  const tail = before.length - lineEnd;
  const rows = diffLines(
    before.slice(lineStart, lineEnd),
    after.slice(lineStart, after.length - tail),
  );

  const hunks: Hunk[] = [];
  let pos = lineStart;
  let i = 0;
  while (i < rows.length) {
    if (rows[i]!.kind === "same") {
      pos += rows[i]!.text.length + 1;
      i += 1;
      continue;
    }
    let removed = "";
    let added = "";
    while (i < rows.length && rows[i]!.kind !== "same") {
      const line = `${rows[i]!.text}\n`;
      if (rows[i]!.kind === "del") removed += line;
      else added += line;
      i += 1;
    }
    let from = pos;
    pos += removed.length;
    if (pos > before.length) {
      // The last line has no line break after it: use the one before instead.
      if (from > 0) {
        from -= 1;
        removed = `\n${removed}`;
        added = `\n${added}`;
      }
      removed = removed.slice(0, -1);
      added = added.slice(0, -1);
    }
    hunks.push(trimHunk(removed, added, from));
  }
  return hunks.filter((h) => h.from !== h.to || h.insert);
}

/** Turn `ytext` into `next`, touching only the parts that differ. */
export function applyTextDiff(ytext: Y.Text, next: string): void {
  for (const h of textHunks(ytext.toString(), next).reverse()) {
    if (h.to > h.from) ytext.delete(h.from, h.to - h.from);
    if (h.insert) ytext.insert(h.from, h.insert);
  }
}

/**
 * Apply the edit `before` → `after` to `live`, which may have moved on since
 * `before` was read. What other people typed in the meantime is kept.
 */
export function mergeTextEdit(
  before: string,
  after: string,
  live: string,
): string {
  if (live === before) return after;
  const base = new Y.Doc();
  base.getText().insert(0, before);
  const state = Y.encodeStateAsUpdate(base);
  const [edited, peers] = [after, live].map((text) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    applyTextDiff(doc.getText(), text);
    return doc;
  });
  Y.applyUpdate(edited!, Y.encodeStateAsUpdate(peers!));
  return edited!.getText().toString();
}
