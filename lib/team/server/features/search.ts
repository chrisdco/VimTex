/**
 * Finds words inside notes. The team keeps a plain copy of each note's text, read
 * again after the room goes quiet, and looks through it with one query.
 *
 * Measured with 1,000 notes on node:sqlite: at 8 KB each the copy takes 9 MB and a
 * search 16 ms; at 40 KB each, 42 MB and 60 ms. A trigram index answers in 3 to 14 ms
 * but takes four times the space, so it is not worth it at the limit of 1,000 rooms.
 */
import { QUIET_MS } from "../../contract.ts";
import type { NoteHit, NoteSearch } from "../../data.ts";
import type { Route } from "../http.ts";
import type { Actor, TeamContext, TeamFeature } from "../types.ts";
import { accessOf, type RoomRow } from "./rooms.ts";

const DAY = 24 * 60 * 60 * 1000;
/** A Durable Object may only make so many calls per run; the rest wait for the next. */
const ROOMS_AT_ONCE = 40;
/** A row in a Durable Object holds 2 MB at most. */
const MAX_TEXT = 500_000;
const MAX_HITS = 50;

const SCHEMA = [
  [`CREATE TABLE note_texts (room_id TEXT PRIMARY KEY, text TEXT NOT NULL, read_at INTEGER NOT NULL)`],
];

/** When a room is next read: soon after it was opened, and once a day while it may be in use. */
const DUE = `SELECT r.id, CASE
    WHEN t.room_id IS NULL THEN 0
    WHEN r.opened_at + ${QUIET_MS} > t.read_at THEN MIN(r.opened_at + ${QUIET_MS}, t.read_at + ${DAY})
    WHEN r.opened_at + ${DAY} > t.read_at OR r.link_policy != 'off' THEN t.read_at + ${DAY}
  END AS at FROM rooms r LEFT JOIN note_texts t ON t.room_id = r.id`;

async function readNotes(ctx: TeamContext): Promise<number | null> {
  const due = ctx.sql.all<{ id: string }>(
    `SELECT id FROM (${DUE}) WHERE at <= ? ORDER BY at LIMIT ?`,
    ctx.now(),
    ROOMS_AT_ONCE,
  );
  await Promise.all(
    due.map(async ({ id }) => {
      const note = await ctx.rooms.readText(id, ctx.teamId).catch(() => null);
      // A room that does not answer keeps the text it had until tomorrow.
      const text = note?.ok ? note.text.slice(0, MAX_TEXT) : null;
      // It may have left the team while it was being read.
      ctx.sql.run(
        `INSERT INTO note_texts (room_id, text, read_at) SELECT id, COALESCE(?, ''), ? FROM rooms WHERE id = ?
         ON CONFLICT (room_id) DO UPDATE SET text = COALESCE(?, text), read_at = excluded.read_at`,
        text,
        ctx.now(),
        id,
        text,
      );
    }),
  );
  const next = ctx.sql.all<{ at: number | null }>(`SELECT MIN(at) AS at FROM (${DUE})`)[0]!.at;
  return next === null ? null : Math.max(next, ctx.now() + 1000);
}

/** As SQLite's lower(): A to Z only, which also keeps every place in the text the same. */
const lower = (text: string) => text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/** The line around the match, cut to a length that fits a list. */
function excerpt(text: string, at: number, length: number): Pick<NoteHit, "before" | "match" | "after"> {
  const lineStart = text.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = text.indexOf("\n", at + length);
  const from = Math.max(lineStart, at - 60);
  const to = Math.min(lineEnd < 0 ? text.length : lineEnd, at + length + 100);
  return {
    before: (from > lineStart ? "…" : "") + text.slice(from, at).trimStart(),
    match: text.slice(at, at + length),
    after: text.slice(at + length, to).trimEnd() + (to < (lineEnd < 0 ? text.length : lineEnd) ? "…" : ""),
  };
}

function search(ctx: TeamContext, actor: Actor, query: string): NoteSearch {
  // An owner or admin can open every room, but that is written in the log. Showing them
  // lines from a room nobody shared with them would go around it.
  const asked = { id: actor.id, role: actor.role === "guest" ? actor.role : ("member" as const) };
  const rooms = ctx.sql
    .all<RoomRow & { read_at: number | null }>(
      `SELECT rooms.*, read_at FROM rooms LEFT JOIN note_texts ON room_id = id
       ORDER BY COALESCE(opened_at, added_at) DESC, id`,
    )
    .filter((room) => accessOf(ctx, asked, room) !== "none");
  const waiting = rooms.filter((room) => room.read_at === null).length;
  if (waiting > 0) ctx.wakeAt(ctx.now());

  const phrase = lower(query).trim().slice(0, 200);
  const words = phrase.split(/\s+/).slice(0, 8);
  const found = new Set(
    phrase.length < 2
      ? []
      : ctx.sql
          .all<{ id: string }>(
            `SELECT room_id AS id FROM note_texts WHERE ${words.map(() => "instr(lower(text), ?) > 0").join(" AND ")}`,
            ...words,
          )
          .map((row) => row.id),
  );
  const matching = rooms.filter((room) => found.has(room.id));
  const hits = matching.slice(0, MAX_HITS).map((room): NoteHit => {
    const { text } = ctx.sql.all<{ text: string }>(`SELECT text FROM note_texts WHERE room_id = ?`, room.id)[0]!;
    const folded = lower(text);
    const whole = folded.indexOf(phrase);
    const at = whole >= 0 ? whole : Math.max(0, folded.indexOf(words[0]!));
    return {
      id: room.id,
      title: room.title,
      readAt: room.read_at!,
      ...excerpt(text, at, whole >= 0 ? phrase.length : words[0]!.length),
    };
  });
  return { hits, more: matching.length - hits.length, waiting };
}

const routes: Route[] = [
  {
    method: "GET",
    path: /^search$/,
    can: "room.read",
    run: ({ ctx, url }, actor) => ({ body: search(ctx, actor, url.searchParams.get("q") ?? "") }),
  },
];

export const noteSearch: TeamFeature = {
  name: "search",
  schema: SCHEMA,
  routes,
  job: readNotes,
  onEvent(ctx, { action, target }) {
    if (action === "room.added" || action === "room.restored") ctx.wakeAt(ctx.now() + 60_000);
    if (action === "room.trashed" || action === "room.removed") {
      ctx.sql.run(`DELETE FROM note_texts WHERE room_id = ?`, target ?? null);
    }
  },
};
