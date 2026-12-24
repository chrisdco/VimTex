/**
 * Ranged AI patch format (#87 / Wave D Level A).
 * Prefer over full-buffer @@@DOCUMENT; keeps hunk metadata for later
 * multi-accept and CM gutter diffs (#88).
 */

export const PATCH_EDIT_START = "@@@PATCH";
export const PATCH_EDIT_END = "@@@END";
export const PATCH_FIND = "@@@FIND";
export const PATCH_THEN = "@@@THEN";

export type AiPatchHunk = {
  /** Stable id within a proposal (h0, h1, …). */
  id: string;
  /** Exact text that must appear in the document (unique preferred). */
  find: string;
  /** Replacement text (may be empty to delete). */
  then: string;
};

export type AiPatchProposal = {
  hunks: AiPatchHunk[];
};

export type ApplyAiPatchResult =
  | { ok: true; after: string; hunks: AppliedAiPatchHunk[] }
  | { ok: false; error: string; hunks: AppliedAiPatchHunk[] };

export type AppliedAiPatchHunk = AiPatchHunk & {
  /** Byte offset of `find` in the document used for this apply step. */
  startOffset: number | null;
  endOffset: number | null;
  applied: boolean;
  error?: string;
};

/**
 * Parse the body between @@@PATCH and @@@END into ordered FIND/THEN hunks.
 * Returns null if the body has no valid hunks.
 */
export function parsePatchBody(body: string): AiPatchProposal | null {
  // Notes use \n; a \r\n reply would never match them.
  const normalized = body.replace(/\r\n/g, "\n").replace(/^\n/, "");
  if (!normalized.trim()) return null;

  const hunks: AiPatchHunk[] = [];
  const lines = normalized.split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!.trimEnd();
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    if (line.trim() !== PATCH_FIND) {
      // Ignore stray prose inside the patch block.
      i += 1;
      continue;
    }
    i += 1;
    const findLines: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== PATCH_THEN) {
      if (lines[i]!.trim() === PATCH_FIND) break;
      findLines.push(lines[i]!);
      i += 1;
    }
    if (i >= lines.length || lines[i]!.trim() !== PATCH_THEN) {
      return null;
    }
    i += 1;
    const thenLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== PATCH_FIND &&
      lines[i]!.trim() !== PATCH_EDIT_END
    ) {
      thenLines.push(lines[i]!);
      i += 1;
    }

    const find = findLines.join("\n");
    const then = thenLines.join("\n");
    if (find.length === 0) {
      return null;
    }
    hunks.push({
      id: `h${hunks.length}`,
      find,
      then,
    });
  }

  // A stray blank line before @@@END is common. It is only real when the FIND
  // ends with a line break too; dropping it then would join two lines.
  const last = hunks.at(-1);
  if (!last) return null;
  if (last.then.endsWith("\n") && !last.find.endsWith("\n")) {
    last.then = last.then.slice(0, -1);
  }
  return { hunks };
}

type PatchEdit = { at: number; removed: number; inserted: number };

/**
 * Where a span of the original document sits after `edits`, or null when an
 * earlier edit touched it.
 */
function mapThroughEdits(
  from: number,
  length: number,
  edits: readonly PatchEdit[],
): number | null {
  let at = from;
  for (const edit of edits) {
    if (at + length <= edit.at) continue;
    if (at < edit.at + edit.removed) return null;
    at += edit.inserted - edit.removed;
  }
  return at;
}

/** Offset of the only match, -1 for none, -2 for several. */
function uniqueIndexOf(text: string, find: string): number {
  const first = text.indexOf(find);
  if (first === -1) return -1;
  return text.indexOf(find, first + 1) === -1 ? first : -2;
}

/**
 * Apply hunks in the order given. A FIND that is unique in the original
 * document is applied there, so text written by an earlier hunk cannot make it
 * ambiguous (renames, swaps). Otherwise it must match exactly once in the
 * current working text, or the hunk fails.
 * Failed hunks are skipped so later independent hunks can still apply
 * (Level A multi-hunk path). Returns ok:false only when nothing applied.
 */
export function applyAiPatch(
  document: string,
  proposal: AiPatchProposal,
): ApplyAiPatchResult {
  let working = document;
  const applied: AppliedAiPatchHunk[] = [];
  const edits: PatchEdit[] = [];
  let successCount = 0;

  for (const hunk of proposal.hunks) {
    const original = uniqueIndexOf(document, hunk.find);
    const mapped =
      original >= 0
        ? mapThroughEdits(original, hunk.find.length, edits)
        : null;
    const first = mapped ?? working.indexOf(hunk.find);
    if (first === -1) {
      applied.push({
        ...hunk,
        startOffset: null,
        endOffset: null,
        applied: false,
        error: "FIND text not found in document",
      });
      continue;
    }
    if (mapped === null && working.indexOf(hunk.find, first + 1) !== -1) {
      applied.push({
        ...hunk,
        startOffset: first,
        endOffset: first + hunk.find.length,
        applied: false,
        error: "FIND text matches more than once; make the snippet unique",
      });
      continue;
    }

    working =
      working.slice(0, first) + hunk.then + working.slice(first + hunk.find.length);
    edits.push({
      at: first,
      removed: hunk.find.length,
      inserted: hunk.then.length,
    });
    applied.push({
      ...hunk,
      startOffset: first,
      endOffset: first + hunk.find.length,
      applied: true,
    });
    successCount += 1;
  }

  if (successCount === 0) {
    return {
      ok: false,
      error: applied[0]?.error ?? "No hunks applied",
      hunks: applied,
    };
  }

  return { ok: true, after: working, hunks: applied };
}

/**
 * Extract a patch block from assistant text.
 * Prefer `@@@PATCH`…`@@@END`. Also recover orphan `@@@FIND`…`@@@THEN`…
 * blocks the model sometimes emits without the PATCH wrapper.
 */
export function extractPatchBlock(
  raw: string,
): { before: string; body: string; after: string } | null {
  const start = raw.indexOf(PATCH_EDIT_START);
  if (start !== -1) {
    const afterStart = start + PATCH_EDIT_START.length;
    let bodyStart = afterStart;
    if (raw[bodyStart] === "\r") bodyStart += 1;
    if (raw[bodyStart] === "\n") bodyStart += 1;

    const end = raw.indexOf(PATCH_EDIT_END, bodyStart);
    if (end === -1) return null;

    return {
      before: raw.slice(0, start),
      body: raw.slice(bodyStart, end).replace(/\r?\n$/, ""),
      after: raw.slice(end + PATCH_EDIT_END.length),
    };
  }

  // Orphan FIND/THEN (missing @@@PATCH) — common model slip.
  const findStart = raw.indexOf(PATCH_FIND);
  if (findStart === -1) return null;

  // Without the end marker the reply may have been cut off mid-sentence.
  const end = raw.indexOf(PATCH_EDIT_END, findStart);
  if (end === -1) return null;

  return {
    before: raw.slice(0, findStart),
    body: raw.slice(findStart, end).replace(/\r?\n$/, ""),
    after: raw.slice(end + PATCH_EDIT_END.length),
  };
}
