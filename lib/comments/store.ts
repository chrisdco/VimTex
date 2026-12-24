import type * as Y from "yjs";
import {
  anchorAt,
  findWords,
  MAX_QUOTE,
  rangeOf,
  wordsAt,
  type Anchor,
  type Range,
} from "./anchor.ts";
import {
  anchorKey,
  cleanName,
  MAX_TEXT,
  messageKey,
  newId,
  readThreads,
  resolvedKey,
  whyFull,
  whyTooMuch,
  type CommentMap,
  type CommentMessage,
  type StoredThread,
} from "./entries.ts";

/** Wait for a pause in typing before looking up where every comment is. */
const TEXT_DELAY_MS = 150;
const REMOTE_DELAY_MS = 40;
/** Someone else's change left comments loose: the first browser to wake ties them. */
const RETIE_MIN_MS = 1_000;
const RETIE_SPREAD_MS = 4_000;

export type CommentThread = StoredThread & {
  /** Null while its text is not in the note. */
  range: Range | null;
  /** The commented words as they are now, or as they last were. */
  quote: string;
  /** 1-based. */
  line: number | null;
};

export type CommentDraft = { anchor: Anchor; range: Range | null; text: string };

export type CommentsSnapshot = {
  /** In note order; the ones whose text is gone come last. */
  threads: readonly CommentThread[];
  draft: CommentDraft | null;
  activeId: string | null;
};

export const NO_COMMENTS: CommentsSnapshot = {
  threads: [],
  draft: null,
  activeId: null,
};

type Words = ReturnType<typeof wordsAt>;

export type CommentStoreOptions = {
  ytext: Y.Text;
  map: CommentMap;
  readOnly: boolean;
  /** This person in this room; see CommentMessage.by. */
  me: string;
};

/** Comments of the open room: where they are, and every change to them. */
export class CommentStore {
  readonly readOnly: boolean;
  readonly me: string;
  private readonly ytext: Y.Text;
  private readonly map: CommentMap;
  private snapshot: CommentsSnapshot = NO_COMMENTS;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retieTimer: ReturnType<typeof setTimeout> | null = null;
  /** The person here changed the text since the last refresh. */
  private changedHere = false;
  /** The commented words as last read, for when they go and come back. */
  private readonly seen = new Map<string, Words>();

  constructor(options: CommentStoreOptions) {
    this.ytext = options.ytext;
    this.map = options.map;
    this.readOnly = options.readOnly;
    this.me = options.me;
  }

  getSnapshot = (): CommentsSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    if (this.listeners.size === 0) {
      this.ytext.observe(this.onText);
      this.map.observe(this.onEntries);
      this.refresh();
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size > 0) return;
      this.ytext.unobserve(this.onText);
      this.map.unobserve(this.onEntries);
      if (this.timer) clearTimeout(this.timer);
      if (this.retieTimer) clearTimeout(this.retieTimer);
      this.timer = null;
      this.retieTimer = null;
    };
  };

  private readonly onText = (_event: unknown, tr: Y.Transaction) => {
    if (tr.local) this.changedHere = true;
    this.schedule(TEXT_DELAY_MS);
  };

  private readonly onEntries = (_event: unknown, tr: Y.Transaction) => {
    if (tr.local) this.refresh();
    else this.schedule(REMOTE_DELAY_MS);
  };

  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), delay);
  }

  /** Read the document again and find where every comment is now. */
  refresh(retieAll = false): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const mayRetie = !this.readOnly && (this.changedHere || retieAll);
    this.changedHere = false;
    const text = this.ytext.toString();
    const fixes: [string, Anchor][] = [];
    let loose = false;

    const threads = readThreads(this.map).map((stored): CommentThread => {
      const { id, anchor } = stored;
      const seen = this.seen.get(id);
      // What this browser knows from its own undo comes first. When others
      // would see something else, the comment needs a new anchor.
      const tied = rangeOf(this.ytext, anchor, true);
      const range =
        tied ??
        (seen ? findWords(text, seen) : null) ??
        findWords(text, anchor);
      const shared = tied && rangeOf(this.ytext, anchor);
      if (range && (shared?.from !== range.from || shared.to !== range.to)) {
        const again = anchorAt(this.ytext, range.from, range.to);
        if (mayRetie && again) fixes.push([id, again]);
        else loose = true;
      } else if (!range && mayRetie && this.wasTied(id) && seen) {
        // Note the words as they were at the end, not as first commented.
        fixes.push([id, { ...anchor, ...seen }]);
      }
      if (range) {
        const now = wordsAt(text, range);
        // While it is being deleted bit by bit, remember the whole of it.
        if (!seen?.quote.includes(now.quote)) this.seen.set(id, now);
      }
      const quote = range
        ? text.slice(range.from, Math.min(range.to, range.from + MAX_QUOTE))
        : anchor.quote;
      return { ...stored, range, quote, line: null };
    });

    threads.sort(
      (a, b) => (a.range?.from ?? Infinity) - (b.range?.from ?? Infinity) || 0,
    );
    let line = 1;
    let read = 0;
    for (const thread of threads) {
      if (!thread.range) break;
      for (; read < thread.range.from; read += 1) if (text[read] === "\n") line += 1;
      thread.line = line;
    }

    const { draft, activeId } = this.snapshot;
    this.set({
      threads,
      draft: draft && { ...draft, range: rangeOf(this.ytext, draft.anchor, true) },
      activeId: threads.some((t) => t.id === activeId) ? activeId : null,
    });

    if (fixes.length > 0) {
      this.write((map) => {
        for (const [id, anchor] of fixes) map.set(anchorKey(id), anchor);
      });
    } else if (loose && !this.readOnly && !this.retieTimer) {
      this.retieTimer = setTimeout(
        () => {
          this.retieTimer = null;
          this.refresh(true);
        },
        RETIE_MIN_MS + Math.random() * RETIE_SPREAD_MS,
      );
    }
  }

  private wasTied(id: string): boolean {
    return this.snapshot.threads.some((t) => t.id === id && t.range !== null);
  }

  private set(patch: Partial<CommentsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  /** The server refuses these from view-only people; this only saves the trip. */
  private write(change: (map: CommentMap) => void): void {
    if (this.readOnly) return;
    this.map.doc!.transact(() => change(this.map), "comments");
  }

  private thread(id: string): CommentThread | undefined {
    return this.snapshot.threads.find((t) => t.id === id);
  }

  setActive(id: string | null): void {
    if (id !== this.snapshot.activeId) this.set({ activeId: id });
  }

  /** Begin a comment on a range. Returns why not, in words, or null. */
  startDraft(range: Range): string | null {
    if (this.readOnly) {
      return "You have a view-only link, so you can read comments but not write them.";
    }
    if (range.to - range.from > MAX_QUOTE) {
      return `Select less text: a comment can cover ${MAX_QUOTE.toLocaleString("en")} characters.`;
    }
    const anchor = anchorAt(this.ytext, range.from, range.to);
    if (!anchor?.quote.trim()) return "Select some text to comment on.";
    const text = this.snapshot.draft?.text ?? "";
    this.set({ draft: { anchor, range, text }, activeId: null });
    return null;
  }

  setDraftText(text: string): void {
    const { draft } = this.snapshot;
    if (draft) this.set({ draft: { ...draft, text } });
  }

  dropDraft(): void {
    this.set({ draft: null });
  }

  /** These return why it did not work, in words, or null. */
  saveDraft(name: string): string | null {
    const { draft, threads } = this.snapshot;
    const text = draft?.text.trim();
    if (!draft || !text) return "Write something first.";
    const full = whyFull(threads, { text: text + draft.anchor.quote });
    if (full) return full;
    const id = newId();
    this.snapshot = { ...this.snapshot, draft: null, activeId: id };
    this.write((map) => {
      map.set(anchorKey(id), draft.anchor);
      map.set(messageKey(id, newId()), this.message(name, text));
    });
    return null;
  }

  reply(id: string, name: string, raw: string): string | null {
    const thread = this.thread(id);
    const text = raw.trim();
    if (!thread) return "This comment was deleted.";
    if (!text) return "Write something first.";
    const full = whyFull(this.snapshot.threads, { text, thread });
    if (full) return full;
    this.write((map) => {
      map.set(messageKey(id, newId()), this.message(name, text));
      // An answer means it is not dealt with after all.
      map.delete(resolvedKey(id));
    });
    return null;
  }

  private message(name: string, text: string) {
    return {
      by: this.me,
      name: cleanName(name),
      text: text.slice(0, MAX_TEXT),
      at: Date.now(),
    };
  }

  edit(id: string, message: CommentMessage, raw: string): string | null {
    const text = raw.trim();
    if (!text) return "Write something first.";
    if (message.by !== this.me || text === message.text) return null;
    if (!this.map.has(messageKey(id, message.id))) return "This comment was deleted.";
    const added = text.length - message.text.length;
    const full = whyTooMuch(this.snapshot.threads, added);
    if (full) return full;
    this.write((map) =>
      map.set(messageKey(id, message.id), {
        by: message.by,
        name: message.name,
        text: text.slice(0, MAX_TEXT),
        at: message.at,
        editedAt: Date.now(),
      }),
    );
    return null;
  }

  /** Removing the last message removes the thread. */
  deleteMessage(id: string, message: CommentMessage): void {
    if (message.by !== this.me) return;
    if (this.thread(id)?.messages.length === 1) this.deleteThread(id);
    else this.write((map) => map.delete(messageKey(id, message.id)));
  }

  deleteThread(id: string): void {
    this.write((map) => {
      for (const key of [...map.keys()]) {
        if (key.startsWith(`${id}/`)) map.delete(key);
      }
    });
    this.seen.delete(id);
  }

  setResolved(id: string, resolved: boolean, name: string): void {
    this.write((map) => {
      if (resolved) map.set(resolvedKey(id), { name: cleanName(name), at: Date.now() });
      else map.delete(resolvedKey(id));
    });
  }
}

/** The open comment after (or before) a place in the note, going round the end. */
export function nextThread(
  threads: readonly CommentThread[],
  from: number,
  back = false,
): CommentThread | null {
  const open = threads.filter((t) => t.range && !t.resolved);
  if (open.length === 0) return null;
  return (
    (back
      ? open.findLast((t) => t.range!.from < from)
      : open.find((t) => t.range!.from > from)) ??
    (back ? open.at(-1)! : open[0]!)
  );
}

/** The innermost open comment around a place in the note. */
export function threadAt(
  threads: readonly CommentThread[],
  offset: number,
): CommentThread | null {
  let best: CommentThread | null = null;
  for (const t of threads) {
    if (!t.range || t.resolved || offset < t.range.from || offset > t.range.to) continue;
    const size = t.range.to - t.range.from;
    if (!best || size < best.range!.to - best.range!.from) best = t;
  }
  return best;
}

/** Open comments with the source they are about, for pasting somewhere else. */
export function commentsAsText(threads: readonly CommentThread[]): string {
  const when = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return threads
    .filter((t) => !t.resolved)
    .map((t) => {
      const place = t.line ? `Line ${t.line}` : "No longer in the note";
      const quote = t.quote.replace(/^/gm, "> ");
      const messages = t.messages.map(
        (m) => `${m.name} (${when.format(m.at)}): ${m.text}`,
      );
      return [place, quote, ...messages].join("\n");
    })
    .join("\n\n");
}
