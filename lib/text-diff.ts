/**
 * Minimal line-oriented diff for AI proposal preview (#27).
 * Not a full Myers implementation — enough to review full-buffer replacements.
 */

export type DiffLineKind = "same" | "add" | "del";

export type DiffLine = {
  kind: DiffLineKind;
  text: string;
  /** 1-based line number in the "before" doc (deletes/same). */
  beforeLine?: number;
  /** 1-based line number in the "after" doc (adds/same). */
  afterLine?: number;
};

/**
 * Line diff. Longer stretches than `maxLines` are first split at lines that
 * occur once on both sides, so two small edits far apart in a long note stay
 * two small edits.
 */
export function diffLines(
  before: string,
  after: string,
  maxLines = 400,
): DiffLine[] {
  const out: DiffLine[] = [];
  diffRange(before.split("\n"), after.split("\n"), 0, 0, maxLines, out);
  return out;
}

function diffRange(
  a: string[],
  b: string[],
  aOffset: number,
  bOffset: number,
  maxLines: number,
  out: DiffLine[],
): void {
  const same = (i: number, j: number) =>
    out.push({
      kind: "same",
      text: a[i]!,
      beforeLine: aOffset + i + 1,
      afterLine: bOffset + j + 1,
    });
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) start += 1;
  let end = 0;
  while (
    end < shorter - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end += 1;
  }
  for (let i = 0; i < start; i += 1) same(i, i);

  const midA = a.slice(start, a.length - end);
  const midB = b.slice(start, b.length - end);
  const anchors =
    midA.length > maxLines || midB.length > maxLines
      ? sharedUniqueLines(midA, midB)
      : [];
  if (anchors.length > 0) {
    let i = 0;
    let j = 0;
    for (const [nextA, nextB] of [...anchors, [midA.length, midB.length]]) {
      diffRange(
        midA.slice(i, nextA),
        midB.slice(j, nextB),
        aOffset + start + i,
        bOffset + start + j,
        maxLines,
        out,
      );
      if (nextA! < midA.length) same(start + nextA!, start + nextB!);
      i = nextA! + 1;
      j = nextB! + 1;
    }
  } else {
    const rows =
      midA.length > maxLines || midB.length > maxLines
        ? coarseDiff(midA, midB)
        : lcsDiff(midA, midB);
    for (const row of rows) {
      if (row.beforeLine != null) row.beforeLine += aOffset + start;
      if (row.afterLine != null) row.afterLine += bOffset + start;
      out.push(row);
    }
  }
  for (let k = end; k > 0; k -= 1) same(a.length - k, b.length - k);
}

/** Lines found once in `a` and once in `b`, as the longest run in order. */
function sharedUniqueLines(a: string[], b: string[]): [number, number][] {
  const once = (lines: string[]) => {
    const at = new Map<string, number>();
    lines.forEach((line, i) => at.set(line, at.has(line) ? -1 : i));
    return at;
  };
  const inB = once(b);
  const pairs: [number, number][] = [];
  for (const [line, i] of once(a)) {
    const j = inB.get(line);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
  }
  pairs.sort((x, y) => x[0] - y[0]);
  // Longest increasing subsequence on the `b` side.
  const tails: number[] = [];
  const previous: number[] = [];
  pairs.forEach(([, j], k) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (pairs[tails[mid]!]![1] < j) low = mid + 1;
      else high = mid;
    }
    previous[k] = low > 0 ? tails[low - 1]! : -1;
    tails[low] = k;
  });
  const run: [number, number][] = [];
  for (let k = tails.at(-1) ?? -1; k >= 0; k = previous[k]!) run.push(pairs[k]!);
  return run.reverse();
}

/**
 * 1-based lines in `before` that a pending AI edit will change or remove (#88).
 * Pure additions mark the preceding before-line when available.
 */
export function changedBeforeLines(before: string, after: string): number[] {
  if (before === after) return [];
  const lines = new Set<number>();
  let lastBeforeLine = 0;
  for (const row of diffLines(before, after)) {
    if (row.beforeLine != null) lastBeforeLine = row.beforeLine;
    if (row.kind === "del" && row.beforeLine != null) {
      lines.add(row.beforeLine);
    } else if (row.kind === "add" && lastBeforeLine > 0) {
      lines.add(lastBeforeLine);
    }
  }
  return [...lines].sort((a, b) => a - b);
}

function coarseDiff(a: string[], b: string[]): DiffLine[] {
  const out: DiffLine[] = [];
  for (let i = 0; i < a.length; i++) {
    out.push({ kind: "del", text: a[i]!, beforeLine: i + 1 });
  }
  for (let i = 0; i < b.length; i++) {
    out.push({ kind: "add", text: b[i]!, afterLine: i + 1 });
  }
  return out;
}

function lcsDiff(a: string[], b: string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  const dp: Uint16Array[] = Array.from(
    { length: n + 1 },
    () => new Uint16Array(m + 1),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i]![j] = (dp[i + 1]![j + 1]! + 1) as number;
      else dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!) as number;
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({
        kind: "same",
        text: a[i]!,
        beforeLine: i + 1,
        afterLine: j + 1,
      });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push({ kind: "del", text: a[i]!, beforeLine: i + 1 });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j]!, afterLine: j + 1 });
      j += 1;
    }
  }
  while (i < n) {
    out.push({ kind: "del", text: a[i]!, beforeLine: i + 1 });
    i += 1;
  }
  while (j < m) {
    out.push({ kind: "add", text: b[j]!, afterLine: j + 1 });
    j += 1;
  }
  return out;
}

export function summarizeDiff(lines: DiffLine[]): {
  added: number;
  removed: number;
} {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "add") added += 1;
    else if (line.kind === "del") removed += 1;
  }
  return { added, removed };
}

/** Focused review rows: changed lines + nearby context, with gap markers. */
export type FocusedDiffRow =
  | { type: "line"; line: DiffLine }
  | { type: "gap" };

/**
 * Collapse unchanged runs so the preview shows only edits plus `context`
 * surrounding lines (and `…` gaps), matching a focused file-diff view.
 */
export function focusDiffLines(
  lines: DiffLine[],
  context = 1,
): FocusedDiffRow[] {
  if (lines.length === 0) return [];

  const keep = lines.map((line) => line.kind !== "same");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.kind === "same") continue;
    for (
      let j = Math.max(0, i - context);
      j <= Math.min(lines.length - 1, i + context);
      j++
    ) {
      keep[j] = true;
    }
  }

  // If everything is unchanged, keep a short peek of the top.
  if (!keep.some(Boolean)) {
    return lines.slice(0, Math.min(lines.length, context + 1)).map((line) => ({
      type: "line" as const,
      line,
    }));
  }

  const out: FocusedDiffRow[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!keep[i]) {
      while (i < lines.length && !keep[i]) i += 1;
      if (i < lines.length && (out.length === 0 || out[out.length - 1]?.type !== "gap")) {
        out.push({ type: "gap" });
      }
      continue;
    }
    out.push({ type: "line", line: lines[i]! });
    i += 1;
  }
  return out;
}
