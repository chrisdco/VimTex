import type * as Y from "yjs";
import { MAX_QUOTE, type Anchor } from "./anchor.ts";

/**
 * What the room's document holds about comments: one Y.Map of small plain
 * values, so two people replying at once never overwrite each other.
 *
 *   <thread>/anchor      where it is tied to the note
 *   <thread>/resolved    { name, at }, only while resolved
 *   <thread>/m/<id>      one message
 *
 * Anyone with an edit link can write anything here, so everything read is
 * rebuilt from checked parts. Names are what people typed; nothing here proves
 * who wrote a comment.
 */

export const MAX_TEXT = 2_000;
export const MAX_THREADS = 200;
export const MAX_MESSAGES = 50;
/** All comments of a room together, in characters. A room saves at most 6 MB. */
export const MAX_TOTAL = 400_000;
const MAX_NAME = 32;
/** People writing at the same moment can pass a limit; show those too. */
const READ_SLACK = 2;
/** Stop looking through a document stuffed with junk. */
const MAX_ENTRIES_READ = 50_000;

export type CommentMessage = {
  id: string;
  /** Random per person, browser and room. Only decides whose Edit button shows. */
  by: string;
  name: string;
  text: string;
  at: number;
  editedAt: number | null;
};

export type StoredThread = {
  id: string;
  anchor: Anchor;
  messages: CommentMessage[];
  resolved: { name: string; at: number } | null;
};

export type CommentMap = Y.Map<unknown>;

const ID = "[a-z0-9]{6,24}";
const KEY = new RegExp(`^(${ID})/(?:(anchor|resolved)|m/(${ID}))$`);

export const anchorKey = (thread: string) => `${thread}/anchor`;
export const resolvedKey = (thread: string) => `${thread}/resolved`;
export const messageKey = (thread: string, id: string) => `${thread}/m/${id}`;

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fields(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** One line, short, without characters that reorder or hide the text around. */
export function cleanName(value: unknown): string {
  const name =
    typeof value === "string"
      ? value
          .slice(0, MAX_NAME * 4)
          .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
          .trim()
          .slice(0, MAX_NAME)
      : "";
  return name || "Someone";
}

function readTime(value: unknown): number | null {
  return typeof value === "number" && value > 0 && value < 8.64e15 ? value : null;
}

function readItem(value: unknown): readonly [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  return value.every((n) => Number.isSafeInteger(n) && n >= 0)
    ? [value[0], value[1]]
    : null;
}

function readAnchor(value: unknown): Anchor | null {
  const raw = fields(value);
  const first = readItem(raw?.first);
  const last = readItem(raw?.last);
  if (!raw || !first || !last) return null;
  const { quote, before, after } = raw;
  if (
    typeof quote !== "string" ||
    typeof before !== "string" ||
    typeof after !== "string" ||
    quote.length > MAX_QUOTE ||
    before.length > 100 ||
    after.length > 100
  ) {
    return null;
  }
  return { first, last, quote, before, after };
}

function readMessage(id: string, value: unknown): CommentMessage | null {
  const raw = fields(value);
  const at = readTime(raw?.at);
  if (!raw || at === null || typeof raw.by !== "string") return null;
  if (typeof raw.text !== "string" || !raw.text.trim()) return null;
  if (raw.text.length > MAX_TEXT || raw.by.length > 64) return null;
  return {
    id,
    by: raw.by,
    name: cleanName(raw.name),
    text: raw.text,
    at,
    editedAt: readTime(raw.editedAt),
  };
}

/** Every well-formed thread with at least one message, oldest first. */
export function readThreads(map: CommentMap): StoredThread[] {
  const threads = new Map<
    string,
    Omit<StoredThread, "id" | "anchor"> & { anchor: Anchor | null }
  >();
  let seen = 0;
  for (const [key, value] of map.entries()) {
    if ((seen += 1) > MAX_ENTRIES_READ) break;
    const match = KEY.exec(key);
    if (!match) continue;
    const [, id, field, messageId] = match;
    let thread = threads.get(id!);
    if (!thread) {
      thread = { anchor: null, messages: [], resolved: null };
      threads.set(id!, thread);
    }
    if (field === "anchor") {
      thread.anchor = readAnchor(value);
    } else if (field === "resolved") {
      const raw = fields(value);
      const at = readTime(raw?.at);
      thread.resolved = at === null ? null : { name: cleanName(raw!.name), at };
    } else if (thread.messages.length < MAX_MESSAGES * READ_SLACK) {
      const message = readMessage(messageId!, value);
      if (message) thread.messages.push(message);
    }
  }
  const out: StoredThread[] = [];
  for (const [id, thread] of threads) {
    if (!thread.anchor || thread.messages.length === 0) continue;
    thread.messages.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    out.push({ ...thread, id, anchor: thread.anchor });
    if (out.length >= MAX_THREADS * READ_SLACK) break;
  }
  return out.sort(
    (a, b) => a.messages[0]!.at - b.messages[0]!.at || (a.id < b.id ? -1 : 1),
  );
}

/** Why this much more text cannot be added, in words for the person; or null. */
export function whyFull(
  threads: readonly StoredThread[],
  adding: { text: string; thread?: StoredThread },
): string | null {
  if (!adding.thread && threads.length >= MAX_THREADS) {
    return `This room has ${MAX_THREADS} comments, the most it can hold. Delete some resolved ones first.`;
  }
  if (adding.thread && adding.thread.messages.length >= MAX_MESSAGES) {
    return `This comment has ${MAX_MESSAGES} messages, the most it can hold. Start a new one.`;
  }
  return whyTooMuch(threads, adding.text.length);
}

export function whyTooMuch(
  threads: readonly StoredThread[],
  added: number,
): string | null {
  let total = added;
  for (const t of threads) {
    total += t.anchor.quote.length;
    for (const m of t.messages) total += m.text.length;
  }
  return added > 0 && total > MAX_TOTAL
    ? "The comments in this room take up all the space they can. Delete some resolved ones first."
    : null;
}
