/**
 * An AI edit against a note that other people keep changing.
 *
 * The AI answers about the note as it was when it was asked. By the time the
 * answer is accepted, others may have typed in it. So every change to the note
 * is followed from the moment of asking, and each part of the edit is matched
 * to where its text is now:
 *
 * - its text is untouched: it can be applied, wherever it sits now;
 * - someone already made the same change: nothing is left to do;
 * - someone changed or removed the text: it is left out, and the person is told.
 *
 * What the review shows and what Accept applies come from the same result.
 * No model is involved, so none of this depends on which one answered.
 */
import { ChangeSet, MapMode, type ChangeDesc } from "@codemirror/state";
import * as Y from "yjs";
import { applyOps, textBlocks, type TextBlock, type TextOp } from "./merge-text-edit.ts";

/** Transaction origin of AI edits. The undo manager has to track it. */
export const AI_EDIT_ORIGIN = "ai-edit";

/** The parts of a workspace an AI edit needs. */
export type LiveNote = {
  readonly ydoc: Y.Doc;
  readonly ytext: Y.Text;
  readonly undoManager: Y.UndoManager;
};

export type AiChangeState =
  | "ready"
  /** Someone already made this change. */
  | "done"
  /** The text it would replace was changed. */
  | "changed"
  /** The text it would replace, or sit next to, was removed. */
  | "gone"
  /** The text was moved and now appears more than once. */
  | "twice"
  /** It fits, but the person chose to leave it out. */
  | "skipped";

export type AiChange = {
  id: string;
  state: AiChangeState;
  /** Ready, but someone edited the same lines too; the result has both. */
  near: boolean;
  /** Ready, but the text was moved to another place. */
  moved: boolean;
  /** 1-based line in the live note. */
  line: number;
  /** The live lines this change is about. Empty when they are gone. */
  now: string;
  /** What the AI wanted these lines to be. */
  wanted: string;
};

export type ResolvedAiEdit = {
  /** The live note. */
  before: string;
  /** The note after Accept. Equal to `before` when nothing can be applied. */
  after: string;
  changes: AiChange[];
  ops: TextOp[];
  /** Who changed the note since the AI was asked. */
  changedBy: "nobody" | "you" | "others" | "both";
};

/** Follows the note from a point in time, to find old text in the live note. */
export class NoteTracker {
  readonly before: string;
  private readonly ytext: Y.Text;
  private desc: ChangeDesc;
  private byMe = false;
  private byOthers = false;
  private readonly listeners = new Set<() => void>();
  private readonly observer = (event: Y.YTextEvent, tr: Y.Transaction) => {
    const changes: { from: number; to?: number; insert?: string }[] = [];
    let pos = 0;
    for (const op of event.delta) {
      if (op.retain) pos += op.retain;
      else if (op.delete) {
        changes.push({ from: pos, to: pos + op.delete });
        pos += op.delete;
      } else {
        // Only the length matters, and "\r\n" would count as one.
        const length = typeof op.insert === "string" ? op.insert.length : 1;
        changes.push({ from: pos, insert: " ".repeat(length) });
      }
    }
    this.desc = this.desc.composeDesc(
      ChangeSet.of(changes, this.desc.newLength).desc,
    );
    if (tr.local) this.byMe = true;
    else this.byOthers = true;
    for (const listener of this.listeners) listener();
  };

  constructor(ytext: Y.Text) {
    this.ytext = ytext;
    this.before = ytext.toString();
    this.desc = ChangeSet.empty(this.before.length).desc;
    ytext.observe(this.observer);
  }

  get changes(): ChangeDesc {
    return this.desc;
  }

  get changedBy(): ResolvedAiEdit["changedBy"] {
    if (this.byMe) return this.byOthers ? "both" : "you";
    return this.byOthers ? "others" : "nobody";
  }

  getText(): string {
    return this.ytext.toString();
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }

  stop(): void {
    this.listeners.clear();
    this.ytext.unobserve(this.observer);
  }
}

/** An edit made from `tracker.before`, kept in step with the live note. */
export class LiveAiEdit {
  private readonly tracker: NoteTracker;
  private readonly blocks: TextBlock[];
  private readonly skipped = new Set<string>();
  private cached: ResolvedAiEdit | null = null;

  constructor(tracker: NoteTracker, after: string) {
    this.tracker = tracker;
    this.blocks = textBlocks(tracker.before, after);
    tracker.onChange(() => {
      this.cached = null;
    });
  }

  resolve(): ResolvedAiEdit {
    if (this.cached) return this.cached;
    const { before, changes, changedBy } = this.tracker;
    const live = this.tracker.getText();
    // Changed and changed back, for example by undo: as if nothing happened.
    const since = live === before ? ChangeSet.empty(before.length).desc : changes;
    this.cached = {
      ...resolveBlocks(this.blocks, before, since, live, this.skipped),
      changedBy,
    };
    return this.cached;
  }

  /** Leave one change out of the edit, or take it back in. */
  setSkipped(changeId: string, skip: boolean): void {
    if (skip) this.skipped.add(changeId);
    else this.skipped.delete(changeId);
    this.cached = null;
  }

  onChange(listener: () => void): void {
    this.tracker.onChange(listener);
  }

  dispose(): void {
    this.tracker.stop();
  }
}

/**
 * Put `edit` in the note as one step of its own in the undo history, so undo
 * takes back the AI's edit and nothing that was typed around it.
 */
export function applyResolvedEdit(note: LiveNote, edit: ResolvedAiEdit): void {
  if (edit.ops.length === 0) return;
  note.undoManager.stopCapturing();
  note.ydoc.transact(() => applyOps(note.ytext, edit.ops), AI_EDIT_ORIGIN);
  note.undoManager.stopCapturing();
}

/** What a person would notice about an edit. Used to spot a last-moment change. */
export function editFingerprint(edit: ResolvedAiEdit): string {
  return JSON.stringify([
    edit.changes.map((c) => [c.state, c.moved, c.now, c.wanted]),
    edit.ops.map((op) => op.insert),
  ]);
}

function resolveBlocks(
  blocks: readonly TextBlock[],
  before: string,
  desc: ChangeDesc,
  live: string,
  skipped: ReadonlySet<string>,
): Omit<ResolvedAiEdit, "changedBy"> {
  const ops: TextOp[] = [];
  const changes = blocks.map((block, i): AiChange => {
    const placed = placeBlock(block, before, desc, live);
    let { state } = placed;
    if (state === "ready" && placed.ops.some((op) => ops.some((o) => overlaps(o, op)))) {
      state = "changed";
    }
    if (state === "ready" && skipped.has(`c${i}`)) state = "skipped";
    if (state === "ready") ops.push(...placed.ops);
    const [from, to] = placed.range;
    const start = live.lastIndexOf("\n", from - 1) + 1;
    const end = live.indexOf("\n", to);
    return {
      id: `c${i}`,
      state,
      near: state === "ready" && placed.near,
      moved: state === "ready" && placed.moved,
      line: live.slice(0, start).split("\n").length,
      now: state === "gone" ? "" : live.slice(start, end === -1 ? live.length : end),
      wanted: block.text,
    };
  });
  ops.sort((a, b) => a.from - b.from || a.to - b.to);
  let after = "";
  let pos = 0;
  for (const op of ops) {
    after += live.slice(pos, op.from) + op.insert;
    pos = op.to;
  }
  return { before: live, after: after + live.slice(pos), changes, ops };
}

function overlaps(a: TextOp, b: TextOp): boolean {
  return a.from < b.to && b.from < a.to;
}

type Placed = {
  state: AiChangeState;
  ops: TextOp[];
  /** Live range the block is about. */
  range: [number, number];
  near: boolean;
  moved: boolean;
};

function placeBlock(
  block: TextBlock,
  before: string,
  desc: ChangeDesc,
  live: string,
): Placed {
  const old = before.slice(block.from, block.to);
  const outer: [number, number] = [
    desc.mapPos(block.from, -1),
    desc.mapPos(block.to, 1),
  ];
  const result = (state: AiChangeState, extra: Partial<Placed> = {}): Placed => ({
    state,
    ops: [],
    range: outer,
    near: false,
    moved: false,
    ...extra,
  });
  const shifted = (at: number) =>
    block.ops.map((op) => ({
      ...op,
      from: op.from - block.from + at,
      to: op.to - block.from + at,
    }));

  // False when whole lines are removed: their line break goes too.
  const insideBlock = block.ops.every(
    (op) => op.from >= block.from && op.to <= block.to,
  );

  if (old) {
    // The same lines, even if someone changed them and changed them back.
    const inner: [number, number] = [
      desc.mapPos(block.from, 1),
      desc.mapPos(block.to, -1),
    ];
    for (const [from, to] of [outer, inner]) {
      const wholeLines =
        (from === 0 || live[from - 1] === "\n") &&
        (to === live.length || live[to] === "\n");
      if (!wholeLines || from > to) continue;
      const now = live.slice(from, to);
      if (now === old && insideBlock) {
        return result("ready", { ops: shifted(from), range: [from, to] });
      }
      if (block.text && now === block.text) return result("done", { range: [from, to] });
    }
  }

  const ops: TextOp[] = [];
  let failed: AiChangeState | null = null;
  let done = 0;
  for (const op of block.ops) {
    const placed = placeOp(op, before, desc, live);
    if (typeof placed !== "string") ops.push(placed);
    else if (placed === "done") done += 1;
    else failed ??= placed;
  }
  if (!failed && done === block.ops.length) return result("done");
  if (!failed) {
    return result("ready", {
      ops,
      near: live.slice(...outer) !== old,
    });
  }

  const gone = live.slice(...outer).trim() === "";
  if (old.trim() && gone) {
    // Cut from here: it may have been pasted somewhere else.
    const pasted = pastedAt(old, desc, live);
    if (pasted.length > 1) {
      return result("twice", { range: [pasted[0]!, pasted[0]! + old.length] });
    }
    if (pasted.length === 1) {
      const at = pasted[0]!;
      const moved = insideBlock
        ? shifted(at)
        : [withOneLineBreak(live, at, at + old.length)];
      return result("ready", {
        ops: moved,
        range: [at, at + old.length],
        moved: true,
      });
    }
  }
  if (!old) return result(failed);
  return result(gone ? "gone" : "changed");
}

function withOneLineBreak(live: string, from: number, to: number): TextOp {
  if (to < live.length) return { from, to: to + 1, insert: "" };
  return { from: Math.max(0, from - 1), to, insert: "" };
}

/** Where `lines` stands as whole lines in text that was added since. */
function pastedAt(lines: string, desc: ChangeDesc, live: string): number[] {
  const found: number[] = [];
  for (let at = live.indexOf(lines); at !== -1; at = live.indexOf(lines, at + 1)) {
    const end = at + lines.length;
    if (at > 0 && live[at - 1] !== "\n") continue;
    if (end < live.length && live[end] !== "\n") continue;
    let old = false;
    desc.iterGaps((_from, from, length) => {
      const shared = live.slice(Math.max(at, from), Math.min(end, from + length));
      if (shared.trim() && from < end && from + length > at) old = true;
    });
    if (!old) found.push(at);
  }
  return found;
}

/** The op in live positions, or why it cannot be placed. */
function placeOp(
  op: TextOp,
  before: string,
  desc: ChangeDesc,
  live: string,
): TextOp | "done" | "changed" | "gone" {
  const outerFrom = desc.mapPos(op.from, -1);
  const outerTo = desc.mapPos(op.to, 1);
  const region = live.slice(outerFrom, outerTo);

  if (op.from === op.to) {
    if (region.trim() && region.trim() === op.insert.trim()) return "done";
    if (neighboursGone(op.from, before, desc, live)) return "gone";
    // New whole lines go next to what others typed there, never inside it.
    if (op.insert.startsWith("\n") && op.from === before.length) {
      const newline = region.indexOf("\n");
      const at = newline === -1 ? outerTo : outerFrom + newline;
      return { from: at, to: at, insert: op.insert };
    }
    if (op.insert.endsWith("\n")) {
      const at = outerFrom + region.lastIndexOf("\n") + 1;
      if (at > 0 && live[at - 1] !== "\n") return "changed";
      return { from: at, to: at, insert: op.insert };
    }
    if (region || desc.mapPos(op.from, 1, MapMode.TrackDel) === null) return "changed";
    const placed = { from: outerFrom, to: outerFrom, insert: op.insert };
    return sameWords(op, placed, before, live) ? placed : "changed";
  }

  const target = before.slice(op.from, op.to);
  const innerFrom = desc.mapPos(op.from, 1);
  const innerTo = desc.mapPos(op.to, -1);
  for (const [from, to] of [[outerFrom, outerTo], [innerFrom, innerTo]] as const) {
    if (from > to || live.slice(from, to) !== target) continue;
    const placed = { from, to, insert: op.insert };
    return sameWords(op, placed, before, live) ? placed : "changed";
  }
  // Someone made the same replacement, or removed what the AI would remove.
  if (region === op.insert && sameWords(op, { from: outerFrom, to: outerTo }, before, live)) {
    return "done";
  }
  return region.trim() === "" ? "gone" : "changed";
}

/** True when the text on both sides of an insert point is no longer there. */
function neighboursGone(
  at: number,
  before: string,
  desc: ChangeDesc,
  live: string,
): boolean {
  const kept = (from: number, to: number) => {
    let found = false;
    desc.iterGaps((gap, liveGap, length) => {
      const start = Math.max(from, gap);
      const end = Math.min(to, gap + length);
      if (start < end && live.slice(liveGap + start - gap, liveGap + end - gap).trim()) {
        found = true;
      }
    });
    return found;
  };
  const left = before.slice(0, at).trimEnd();
  const rightStart = before.length - before.slice(at).trimStart().length;
  const rightBreak = before.indexOf("\n", rightStart);
  const sides: [number, number][] = [];
  if (left) sides.push([left.lastIndexOf("\n") + 1, left.length]);
  if (rightStart < before.length) {
    sides.push([rightStart, rightBreak === -1 ? before.length : rightBreak]);
  }
  return sides.length > 0 && !sides.some(([from, to]) => kept(from, to));
}

const WORD = /[\\\p{L}\p{N}]/u;
const WORD_BEFORE = /(?:[\\\p{L}\p{N}]|(?<=\p{N})[.,])*$/u;
const WORD_AFTER = /^(?:[\\\p{L}\p{N}]|[.,](?=\p{N}))*/u;

/**
 * True when the word or number around the op still reads the same. Without
 * this, "1" → "2" in what is now "15" would give "25", which nobody wrote.
 */
function sameWords(
  op: TextOp,
  placed: { from: number; to: number },
  before: string,
  live: string,
): boolean {
  const target = before.slice(op.from, op.to);
  const left = (text: string, at: number) =>
    WORD_BEFORE.exec(text.slice(Math.max(0, at - 64), at))![0];
  const right = (text: string, at: number) =>
    WORD_AFTER.exec(text.slice(at, at + 64))![0];
  const first = [target[0], op.insert[0]].some((c) => c && WORD.test(c));
  const last = [target.at(-1), op.insert.at(-1)].some((c) => c && WORD.test(c));
  return (
    (!first || left(before, op.from) === left(live, placed.from)) &&
    (!last || right(before, op.to) === right(live, placed.to))
  );
}

/** Plain words for why a change is left out, or null when it is not. */
export function whyLeftOut(
  change: Pick<AiChange, "state">,
  changedBy: ResolvedAiEdit["changedBy"],
): string | null {
  const who = changedBy === "you" ? "You" : "Someone";
  switch (change.state) {
    case "ready":
    case "skipped":
      return null;
    case "done":
      return "Already in the note.";
    case "changed":
      return changedBy === "both"
        ? "This was changed after the AI read it, so it stays as it is."
        : `${who} changed this after the AI read it, so it stays as it is.`;
    case "gone":
      return changedBy === "both"
        ? "This text was removed, so there is nothing to change."
        : `${who} removed this text, so there is nothing to change.`;
    case "twice":
      return "This text was moved and is now in the note more than once.";
  }
}

/** One line above the review when a change moved with the note, else null. */
export function whatFollowed(
  changes: readonly AiChange[],
  changedBy: ResolvedAiEdit["changedBy"],
): string | null {
  const who = changedBy === "you" ? "You" : "Someone";
  if (changes.some((c) => c.near)) {
    return changedBy === "both"
      ? "These lines were edited too. The result keeps both."
      : `${who} edited here too. The result keeps both.`;
  }
  if (changes.some((c) => c.moved)) {
    return changedBy === "both"
      ? "This text was moved. The change follows it."
      : `${who} moved this text. The change follows it.`;
  }
  return null;
}
