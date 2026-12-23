/**
 * Rooms leave a team's lists at once, but their text only after 30 days.
 *
 * Every step is written down before the room is asked to do anything, and
 * crossed out after the room said yes. So a step that is interrupted, or a room
 * that can't be reached, is simply done again by the job.
 */
import { TRASH_MS, type TrashedRoom } from "../../data.ts";
import { linksWider, type LinkPolicy } from "../../contract.ts";
import { can } from "../../policy.ts";
import { TeamError, type Route } from "../http.ts";
import { requireSpace } from "../limits.ts";
import type { Actor, SqlValue, TeamContext, TeamFeature } from "../types.ts";
import { recheckLinks } from "../links.ts";
import { findRoom, mayManageRoom } from "./rooms.ts";

/** A Durable Object may only make so many calls per run; the rest wait for the next. */
const ROOMS_AT_ONCE = 40;

type TrashRow = {
  room_id: string;
  title: string;
  /** The row it had in `rooms`, whatever columns that has, so restoring brings all of it back. */
  room: string;
  by_id: string | null;
  by_name: string;
  trashed_at: number;
  gone_at: number;
  shut: number;
  tries: number;
};

const SCHEMA = [
  [
    `CREATE TABLE trash (
      room_id TEXT PRIMARY KEY, title TEXT NOT NULL, room TEXT NOT NULL,
      by_id TEXT, by_name TEXT NOT NULL, trashed_at INTEGER NOT NULL, gone_at INTEGER NOT NULL,
      shut INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0,
      next_try INTEGER NOT NULL DEFAULT 0)`,
  ],
];

/** Takes a room out of the team's lists and closes it. `actor` is null when the team's rule did it. */
export async function moveToTrash(
  ctx: TeamContext,
  actor: Pick<Actor, "id" | "name"> | null,
  roomId: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  const row = ctx.sql.all<Record<string, SqlValue>>(`SELECT * FROM rooms WHERE id = ?`, roomId)[0];
  if (!row) return;
  const now = ctx.now();
  ctx.sql.transaction(() => {
    ctx.sql.run(
      `INSERT INTO trash (room_id, title, room, by_id, by_name, trashed_at, gone_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      roomId,
      row.title!,
      JSON.stringify(row),
      actor?.id ?? null,
      actor?.name ?? "The unused rooms rule",
      now,
      now + TRASH_MS,
    );
    // From here nobody gets a new pass. The room itself is told next.
    ctx.sql.run(`DELETE FROM rooms WHERE id = ?`, roomId);
  });
  ctx.record(actor, {
    action: "room.trashed",
    target: roomId,
    detail: { title: row.title, goneAt: now + TRASH_MS, ...detail },
  });
  await shutRooms(ctx);
  ctx.wakeAt(nextStep(ctx)!);
}

/** One failed try waits a second, then two, then four, up to an hour. */
function tryLater(ctx: TeamContext, row: TrashRow): void {
  ctx.sql.run(
    `UPDATE trash SET tries = tries + 1, next_try = ? WHERE room_id = ?`,
    ctx.now() + Math.min(1000 * 2 ** row.tries, 60 * 60 * 1000),
    row.room_id,
  );
}

/** Ends links and passes of rooms that were just put in the trash. */
async function shutRooms(ctx: TeamContext): Promise<void> {
  const rows = ctx.sql.all<TrashRow>(
    `SELECT * FROM trash WHERE shut = 0 AND gone_at > ? AND next_try <= ? LIMIT ?`,
    ctx.now(),
    ctx.now(),
    ROOMS_AT_ONCE,
  );
  await Promise.all(
    rows.map(async (row) => {
      const done = await ctx.rooms
        .shut(row.room_id, ctx.teamId, ctx.now(), row.gone_at)
        .catch(() => false);
      if (done) ctx.sql.run(`UPDATE trash SET shut = 1, tries = 0 WHERE room_id = ?`, row.room_id);
      else tryLater(ctx, row);
    }),
  );
}

/** Removes the text of rooms whose time is up. The row goes last, so a stop halfway is repeated. */
async function eraseRooms(ctx: TeamContext): Promise<void> {
  const rows = ctx.sql.all<TrashRow>(
    `SELECT * FROM trash WHERE gone_at <= ? AND next_try <= ? ORDER BY gone_at LIMIT ?`,
    ctx.now(),
    ctx.now(),
    ROOMS_AT_ONCE,
  );
  await Promise.all(
    rows.map(async (row) => {
      const done = await ctx.rooms.erase(row.room_id, ctx.teamId).catch(() => false);
      if (!done) return tryLater(ctx, row);
      if (ctx.sql.all(`SELECT 1 FROM trash WHERE room_id = ?`, row.room_id).length === 0) return;
      ctx.sql.transaction(() => {
        for (const table of ["trash", "room_grants", "room_opens", "pending_drops", "room_stats"]) {
          ctx.sql.run(`DELETE FROM ${table} WHERE room_id = ?`, row.room_id);
        }
      });
      ctx.record(null, { action: "room.deleted", target: row.room_id, detail: { title: row.title } });
    }),
  );
}

/** When the trash next has something to do, or null when it is empty. */
function nextStep(ctx: TeamContext): number | null {
  return ctx.sql.all<{ at: number | null }>(
    `SELECT MIN(MAX(next_try, CASE WHEN shut = 0 THEN 0 ELSE gone_at END)) AS at FROM trash`,
  )[0]!.at;
}

export async function emptyTrash(ctx: TeamContext): Promise<number | null> {
  await eraseRooms(ctx);
  await shutRooms(ctx);
  const next = nextStep(ctx);
  return next === null ? null : Math.max(next, ctx.now() + 100);
}

/** What this person may see and restore: everything for admins, for others what they put there or added. */
function visible(ctx: TeamContext, actor: Actor): TrashRow[] {
  const all = ctx.sql.all<TrashRow>(`SELECT * FROM trash WHERE gone_at > ? ORDER BY trashed_at DESC, room_id`, ctx.now());
  if (can(actor.role, "room.manage")) return all;
  if (actor.role !== "member") return [];
  return all.filter(
    (row) => row.by_id === actor.id || (JSON.parse(row.room) as { added_by: string }).added_by === actor.id,
  );
}

function trashed(ctx: TeamContext, actor: Actor, id: string): TrashRow {
  const row = visible(ctx, actor).find((r) => r.room_id === id);
  if (!row) throw new TeamError(404, "That room is not in the trash.");
  return row;
}

const ID = "([a-zA-Z0-9_-]{4,64})";

const routes: Route[] = [
  {
    method: "GET",
    path: /^trash$/,
    can: "room.list",
    run: ({ ctx }, actor) => ({
      body: {
        rooms: visible(ctx, actor).map(
          (row): TrashedRoom => ({
            id: row.room_id,
            title: row.title,
            byName: row.by_name,
            trashedAt: row.trashed_at,
            goneAt: row.gone_at,
          }),
        ),
      },
    }),
  },
  {
    method: "POST",
    path: new RegExp(`^rooms/${ID}/trash$`),
    can: "room.list",
    async run({ ctx, params }, actor) {
      const { row, access } = findRoom(ctx, actor, params[0]!);
      if (!mayManageRoom(actor, row, access)) {
        throw new TeamError(403, "Only an admin or the person who added this room can move it to trash.");
      }
      await moveToTrash(ctx, actor, row.id);
      return { body: { ok: true } };
    },
  },
  {
    method: "POST",
    path: new RegExp(`^trash/${ID}/restore$`),
    can: "room.list",
    async run({ ctx, params }, actor) {
      const row = trashed(ctx, actor, params[0]!);
      // Otherwise the order to shut it could arrive after the order to reopen it.
      if (!row.shut) throw new TeamError(409, "This room is still being closed. Try again in a moment.");
      requireSpace(ctx, "rooms");
      const room = JSON.parse(row.room) as Record<string, SqlValue> & { link_policy: LinkPolicy };
      // The team may have narrowed its rule for links in the meantime.
      const most = ctx.settings().maxLinkPolicy;
      if (linksWider(room.link_policy, most)) room.link_policy = most;
      const opened = await ctx.rooms.reopen(row.room_id, ctx.teamId, room.link_policy);
      if (!opened.ok) throw new TeamError(opened.status, opened.error);
      const columns = Object.keys(room);
      ctx.sql.transaction(() => {
        // Someone may have deleted it for good while the room was being asked.
        const still = ctx.sql.all(
          `SELECT 1 FROM trash WHERE room_id = ? AND gone_at > ?`,
          row.room_id,
          ctx.now(),
        );
        if (still.length === 0) throw new TeamError(409, "This room was just deleted for good.");
        ctx.sql.run(
          `INSERT OR IGNORE INTO rooms (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          ...Object.values(room),
        );
        // Being restored counts as being used, so the unused rooms rule starts again.
        ctx.sql.run(`UPDATE room_stats SET used_at = ? WHERE room_id = ?`, ctx.now(), row.room_id);
        ctx.sql.run(`DELETE FROM trash WHERE room_id = ?`, row.room_id);
      });
      recheckLinks(ctx, row.room_id);
      ctx.record(actor, { action: "room.restored", target: row.room_id, detail: { title: row.title } });
      return { body: { ok: true } };
    },
  },
  {
    // Not waiting for the 30 days, for something that should never have been written.
    method: "DELETE",
    path: new RegExp(`^trash/${ID}$`),
    can: "room.manage",
    async run({ ctx, params }, actor) {
      const row = trashed(ctx, actor, params[0]!);
      ctx.sql.run(`UPDATE trash SET gone_at = ?, next_try = 0 WHERE room_id = ?`, ctx.now(), row.room_id);
      ctx.record(actor, { action: "room.delete_asked", target: row.room_id, detail: { title: row.title } });
      const next = await emptyTrash(ctx);
      if (next !== null) ctx.wakeAt(next);
      return { body: { ok: true } };
    },
  },
];

export const trash: TeamFeature = { name: "trash", schema: SCHEMA, routes, job: emptyTrash };
