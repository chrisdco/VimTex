import type * as Y from "yjs";
import { diffLines } from "./text-diff.ts";

export type TextOp = { from: number; to: number; insert: string };

/** Neighbouring changed lines, as the smallest replacements that do the job. */
export type TextBlock = {
  /** The whole old lines, without the last line break. Empty for new lines. */
  from: number;
  to: number;
  /** What those lines become. */
  text: string;
  ops: TextOp[];
};

/** True when `index` would cut a surrogate pair (an emoji) in half. */
function splitsPair(text: string, index: number): boolean {
  return /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(index - 1, index + 1));
}

/** Drop the start and end that both sides share. */
function trimOp(before: string, after: string, offset: number): TextOp {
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

/** The parts of `before` that have to change to turn it into `after`. */
export function textBlocks(before: string, after: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  const rows = diffLines(before, after);
  let pos = 0;
  let i = 0;
  while (i < rows.length) {
    if (rows[i]!.kind === "same") {
      pos += rows[i]!.text.length + 1;
      i += 1;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (i < rows.length && rows[i]!.kind !== "same") {
      (rows[i]!.kind === "del" ? removed : added).push(rows[i]!.text);
      i += 1;
    }
    const from = pos;
    for (const line of removed) pos += line.length + 1;
    const to = removed.length > 0 ? pos - 1 : pos;
    const text = added.join("\n");
    const ops: TextOp[] = [];
    if (removed.length === added.length) {
      // Line for line, so a small change on each stays small.
      let at = from;
      removed.forEach((line, n) => {
        ops.push(trimOp(line, added[n]!, at));
        at += line.length + 1;
      });
    } else if (removed.length > 0 && added.length > 0) {
      ops.push(trimOp(removed.join("\n"), text, from));
    } else {
      // Whole lines come or go, with the line break after them. The last line
      // has none, so there it is the one before.
      const atEnd = pos > before.length;
      const lines = atEnd && from > 0 ? `\n${text}` : `${text}\n`;
      const start = atEnd && from > 0 ? from - 1 : from;
      ops.push(
        removed.length > 0
          ? { from: start, to: Math.min(pos, before.length), insert: "" }
          : { from: Math.min(start, before.length), to: Math.min(start, before.length), insert: lines },
      );
    }
    blocks.push({
      from: Math.min(from, before.length),
      to: Math.min(to, before.length),
      text,
      ops: ops.filter((op) => op.from !== op.to || op.insert),
    });
  }
  return blocks;
}

/** Turn `ytext` into `next`, touching only the parts that differ. */
export function applyTextDiff(ytext: Y.Text, next: string): void {
  applyOps(
    ytext,
    textBlocks(ytext.toString(), next).flatMap((block) => block.ops),
  );
}

/** `ops` must be in order and must not overlap. */
export function applyOps(ytext: Y.Text, ops: readonly TextOp[]): void {
  for (const op of [...ops].reverse()) {
    if (op.to > op.from) ytext.delete(op.from, op.to - op.from);
    if (op.insert) ytext.insert(op.from, op.insert);
  }
}
