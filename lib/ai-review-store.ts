/**
 * Client-local source of truth for AI document proposals (#27 / review UX).
 * Not synced via Yjs: only the person who asked can accept. While an edit waits
 * for review it follows the live note (see ai-live-edit.ts), so `before` is
 * always the note as it is now and `after` is exactly what Accept gives.
 */

import {
  applyResolvedEdit,
  editFingerprint,
  LiveAiEdit,
  NoteTracker,
  type AiChange,
  type LiveNote,
  type ResolvedAiEdit,
} from "./ai-live-edit.ts";
import type { AppliedAiPatchHunk } from "./ai-patch";

/** A change that showed up this recently has not been read by anyone. */
export const UNSEEN_MS = 400;

export type AiEditSource = "chat" | "selection" | "slash" | "diagnostics";

/** How the model proposed the edit — patch is primary (#87); document is fallback. */
export type AiEditKind = "document" | "patch";

export type PendingAiEdit = {
  messageId: string;
  before: string;
  after: string;
  source: AiEditSource;
  createdAt: number;
  /** Defaults to document for older callers. */
  kind?: AiEditKind;
  /** Populated for kind === "patch" (applied + skipped hunks). */
  hunks?: AppliedAiPatchHunk[];
  /** Each part of the edit and whether it still fits the live note. */
  changes?: readonly AiChange[];
  changedBy?: ResolvedAiEdit["changedBy"];
};

/** `before` is the note just before the edit went in, for a checkpoint. */
export type AiApplyResult =
  | { status: "applied"; before: string; applied: number; leftOut: number }
  /** The proposal changed a moment before the click. Nothing was applied. */
  | { status: "look-again" }
  /** No part of the edit fits the note any more. Nothing was applied. */
  | { status: "nothing-left" };

export type AiUndoResult = "undone" | "partly" | "changed-since";

type AppliedAiEdit = {
  /** The way back, following what is typed after the edit. */
  back: LiveAiEdit;
  /** Our step in the undo history. */
  step: unknown;
};

/** "unused": nothing in the edit still fitted the note. */
export type AiEditOutcome = "accepted" | "rejected" | "auto" | "unused";

export type AiReviewSnapshot = {
  pending: PendingAiEdit | null;
  outcomes: Record<string, AiEditOutcome>;
  /** Last auto-applied edit available for Undo. */
  lastAuto: PendingAiEdit | null;
};

type Listener = () => void;

export class AiReviewStore {
  private pending: PendingAiEdit | null = null;
  private live: LiveAiEdit | null = null;
  private follow: (() => void) | null = null;
  private fingerprint = "";
  private changedAt = Number.NEGATIVE_INFINITY;
  private applied: AppliedAiEdit | null = null;
  private outcomes: Record<string, AiEditOutcome> = {};
  private lastAuto: PendingAiEdit | null = null;
  private listeners = new Set<Listener>();
  /** Cached for useSyncExternalStore — must be referentially stable between emits. */
  private snapshot: AiReviewSnapshot = {
    pending: null,
    outcomes: {},
    lastAuto: null,
  };

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): AiReviewSnapshot {
    return this.snapshot;
  }

  getPending(): PendingAiEdit | null {
    return this.pending;
  }

  hasPending(): boolean {
    return this.pending != null;
  }

  /** Show `edit` for review. With `live` it follows the note until answered. */
  setPending(edit: PendingAiEdit, live?: LiveAiEdit): void {
    this.dropPending();
    this.changedAt = Number.NEGATIVE_INFINITY;
    if (!live) {
      this.pending = edit;
      this.emit();
      return;
    }
    const follow = () => {
      const now = live.resolve();
      const fingerprint = editFingerprint(now);
      if (this.live === live && fingerprint !== this.fingerprint) {
        this.changedAt = Date.now();
      }
      this.fingerprint = fingerprint;
      this.pending = {
        ...edit,
        before: now.before,
        after: now.after,
        changes: now.changes,
        changedBy: now.changedBy,
      };
      this.live = live;
      this.emit();
    };
    this.follow = follow;
    live.onChange(follow);
    follow();
  }

  /** Leave one change out of the pending edit, or take it back in. */
  setSkipped(changeId: string, skip: boolean): void {
    if (!this.live) return;
    this.live.setSkipped(changeId, skip);
    // The person did this, so it is not news to them.
    const { changedAt } = this;
    this.follow?.();
    this.changedAt = changedAt;
  }

  /**
   * Put the pending edit in `note`: what the review shows, nothing else. Runs
   * in one go, so a second click finds nothing pending.
   */
  accept(note: LiveNote, now: number = Date.now()): AiApplyResult | null {
    const { pending, live } = this;
    if (!pending || !live) return null;
    const sinceChange = now - this.changedAt;
    if (sinceChange >= 0 && sinceChange < UNSEEN_MS) return { status: "look-again" };
    const edit = live.resolve();
    if (edit.ops.length === 0) return { status: "nothing-left" };
    this.dropPending();
    const result = this.apply(note, edit);
    this.outcomes = { ...this.outcomes, [pending.messageId]: "accepted" };
    this.emit();
    return result;
  }

  /** Apply without a review. `takeBack` undoes it. */
  applyNow(note: LiveNote, edit: PendingAiEdit, live: LiveAiEdit): AiApplyResult {
    this.dropPending();
    const resolved = live.resolve();
    live.dispose();
    if (resolved.ops.length === 0) {
      this.outcomes = { ...this.outcomes, [edit.messageId]: "unused" };
      this.emit();
      return { status: "nothing-left" };
    }
    const result = this.apply(note, resolved);
    this.commitAuto(edit);
    return result;
  }

  /** Undo the last applied edit, and nothing that was typed since. */
  takeBack(note: LiveNote): AiUndoResult | null {
    const last = this.applied;
    if (!last) return null;
    const back = last.back.resolve();
    const missed = back.changes.some((c) => c.state !== "ready" && c.state !== "done");
    this.dropApplied();
    this.takeLastAuto();
    if (back.ops.length === 0) return missed ? "changed-since" : "undone";
    if (!missed && note.undoManager.undoStack.at(-1) === last.step) {
      // Still the last step: use the history, so redo works too.
      note.undoManager.undo();
    } else {
      applyResolvedEdit(note, back);
    }
    return missed ? "partly" : "undone";
  }

  private apply(note: LiveNote, resolved: ResolvedAiEdit): AiApplyResult {
    applyResolvedEdit(note, resolved);
    this.dropApplied();
    this.applied = {
      back: new LiveAiEdit(new NoteTracker(note.ytext), resolved.before),
      step: note.undoManager.undoStack.at(-1),
    };
    const applied = resolved.changes.filter((c) => c.state === "ready").length;
    const leftOut = resolved.changes.filter(
      (c) => !["ready", "done", "skipped"].includes(c.state),
    ).length;
    return { status: "applied", before: resolved.before, applied, leftOut };
  }

  private dropPending(): void {
    this.live?.dispose();
    this.live = null;
    this.follow = null;
    this.pending = null;
    this.fingerprint = "";
  }

  private dropApplied(): void {
    this.applied?.back.dispose();
    this.applied = null;
  }

  clearPending(): void {
    if (this.pending == null) return;
    this.dropPending();
    this.emit();
  }

  markOutcome(messageId: string, outcome: AiEditOutcome): void {
    this.outcomes = { ...this.outcomes, [messageId]: outcome };
    this.emit();
  }

  /** After auto-apply: clear pending, record outcome, keep undo buffer. */
  commitAuto(edit: PendingAiEdit): void {
    this.dropPending();
    this.lastAuto = edit;
    this.outcomes = { ...this.outcomes, [edit.messageId]: "auto" };
    this.emit();
  }

  /** After Reject. */
  commitRejected(messageId: string): void {
    this.dropPending();
    this.outcomes = { ...this.outcomes, [messageId]: "rejected" };
    this.emit();
  }

  takeLastAuto(): PendingAiEdit | null {
    const edit = this.lastAuto;
    this.lastAuto = null;
    if (edit) this.emit();
    return edit;
  }

  clearLastAuto(): void {
    if (this.lastAuto == null) return;
    this.lastAuto = null;
    this.emit();
  }

  /** Reset when room / workspace changes. */
  reset(): void {
    this.dropApplied();
    if (
      this.pending == null &&
      this.lastAuto == null &&
      Object.keys(this.outcomes).length === 0
    ) {
      return;
    }
    this.dropPending();
    this.outcomes = {};
    this.lastAuto = null;
    this.emit();
  }

  private emit(): void {
    this.snapshot = {
      pending: this.pending,
      outcomes: this.outcomes,
      lastAuto: this.lastAuto,
    };
    for (const listener of this.listeners) listener();
  }
}
