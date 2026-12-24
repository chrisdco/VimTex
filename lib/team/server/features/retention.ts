/**
 * An optional rule: rooms nobody has used for a chosen time go to trash.
 * It never acts without a warning in the log 14 days ahead, also right after it
 * is turned on, and a room used in the meantime starts again from zero.
 */
import { RETENTION_DAYS, RETENTION_WARNING_MS, type Retention, type RetentionRoom } from "../../data.ts";
import { TeamError, type Route } from "../http.ts";
import type { TeamContext, TeamFeature } from "../types.ts";
import { moveToTrash } from "./trash.ts";
import { measureRoom } from "./usage.ts";

const DAY = 24 * 60 * 60 * 1000;
const ROOMS_AT_ONCE = 20;

type Row = { id: string; title: string; used_at: number; checked_at: number | null; warned_at: number | null };

const SCHEMA = [
  [
    // No row means the rule is off.
    `CREATE TABLE retention (id INTEGER PRIMARY KEY CHECK (id = 1), days INTEGER NOT NULL)`,
    `CREATE TABLE retention_rooms (
      room_id TEXT PRIMARY KEY, keep INTEGER NOT NULL DEFAULT 0, warned_at INTEGER)`,
  ],
];

/** Opening a room as a member, changing its text, or adding it to the team all count as using it. */
const USED = `MAX(r.added_at, COALESCE(r.opened_at, 0), COALESCE(s.used_at, 0))`;

function unusedSince(ctx: TeamContext, time: number): Row[] {
  return ctx.sql.all<Row>(
    `SELECT r.id, r.title, ${USED} AS used_at, s.checked_at,
            CASE WHEN k.warned_at > ${USED} THEN k.warned_at END AS warned_at
     FROM rooms r
     LEFT JOIN room_stats s ON s.room_id = r.id
     LEFT JOIN retention_rooms k ON k.room_id = r.id
     WHERE COALESCE(k.keep, 0) = 0 AND ${USED} <= ?
     ORDER BY used_at, r.id`,
    time,
  );
}

const ruleDays = (ctx: TeamContext): number | null =>
  ctx.sql.all<{ days: number }>(`SELECT days FROM retention`)[0]?.days ?? null;

const movesAt = (row: Row, days: number, now: number) =>
  Math.max(row.used_at + days * DAY, (row.warned_at ?? now) + RETENTION_WARNING_MS);

async function applyRule(ctx: TeamContext): Promise<number | null> {
  const days = ruleDays(ctx);
  if (days === null) return null;
  const now = ctx.now();
  const near = unusedSince(ctx, now - days * DAY + RETENTION_WARNING_MS);
  // Longest unchecked first, so rooms that don't answer can't hold up the others.
  const ready = near
    .filter((row) => row.warned_at === null || movesAt(row, days, now) <= now)
    .sort((a, b) => (a.checked_at ?? 0) - (b.checked_at ?? 0));
  for (const row of ready.slice(0, ROOMS_AT_ONCE)) {
    // The room knows about people who came by link; the team does not.
    const fresh = await measureRoom(ctx, row.id);
    // Anything can have happened while waiting for the answer, so look again.
    if (!fresh || ruleDays(ctx) !== days) continue;
    const still = unusedSince(ctx, now - days * DAY + RETENTION_WARNING_MS).find((r) => r.id === row.id);
    if (!still) continue;
    if (still.warned_at === null) {
      ctx.sql.run(
        `INSERT INTO retention_rooms (room_id, warned_at) VALUES (?, ?)
         ON CONFLICT (room_id) DO UPDATE SET warned_at = excluded.warned_at`,
        row.id,
        now,
      );
      ctx.record(null, {
        action: "room.unused_warning",
        target: row.id,
        detail: { title: row.title, movesAt: movesAt({ ...still, warned_at: now }, days, now) },
      });
    } else if (movesAt(still, days, now) <= now) {
      await moveToTrash(ctx, null, row.id, { unusedDays: days });
    }
  }
  return ready.length > ROOMS_AT_ONCE ? now + 60_000 : now + DAY;
}

const routes: Route[] = [
  {
    // With ?days= this is the preview of a rule that is not on yet.
    method: "GET",
    path: /^retention$/,
    can: "team.update",
    run({ ctx, url }) {
      const days = ruleDays(ctx);
      const asked = Number(url.searchParams.get("days")) || days;
      const now = ctx.now();
      const touches = asked
        ? unusedSince(ctx, now - asked * DAY + RETENTION_WARNING_MS).map(
            (row): RetentionRoom => ({
              id: row.id,
              title: row.title,
              usedAt: row.used_at,
              movesAt: movesAt(row, asked, now),
            }),
          )
        : [];
      const body: Retention = {
        days,
        touches,
        kept: ctx.sql.all<{ id: string; title: string }>(
          `SELECT r.id, r.title FROM rooms r JOIN retention_rooms k ON k.room_id = r.id
           WHERE k.keep = 1 ORDER BY r.title`,
        ),
        serverExpires: ctx.sql.all(`SELECT 1 FROM room_stats WHERE expires_at IS NOT NULL LIMIT 1`).length > 0,
      };
      return { body };
    },
  },
  {
    method: "POST",
    path: /^retention$/,
    can: "team.update",
    run({ ctx, body }, actor) {
      const days = body.days ?? null;
      if (days !== null && !RETENTION_DAYS.includes(days as (typeof RETENTION_DAYS)[number])) {
        throw new TeamError(400, `Choose one of ${RETENTION_DAYS.join(", ")} days, or none.`);
      }
      const from = ruleDays(ctx);
      if (from === days) return { body: { days } };
      ctx.sql.transaction(() => {
        ctx.sql.run(`DELETE FROM retention`);
        // Warnings belong to the rule they were given under.
        ctx.sql.run(`UPDATE retention_rooms SET warned_at = NULL`);
        if (days !== null) ctx.sql.run(`INSERT INTO retention (id, days) VALUES (1, ?)`, days as number);
      });
      ctx.record(actor, { action: "team.unused_rule_changed", detail: { from, to: days } });
      ctx.wakeAt(ctx.now());
      return { body: { days } };
    },
  },
  {
    method: "POST",
    path: /^retention\/keep$/,
    can: "team.update",
    run({ ctx, body }, actor) {
      const room = ctx.sql.all<{ id: string; title: string }>(
        `SELECT id, title FROM rooms WHERE id = ?`,
        String(body.roomId ?? ""),
      )[0];
      if (!room) throw new TeamError(404, "That room is not in this team.");
      const keep = body.keep === true;
      ctx.sql.run(
        `INSERT INTO retention_rooms (room_id, keep) VALUES (?, ?)
         ON CONFLICT (room_id) DO UPDATE SET keep = excluded.keep, warned_at = NULL`,
        room.id,
        keep ? 1 : 0,
      );
      ctx.record(actor, { action: keep ? "room.kept" : "room.not_kept", target: room.id, detail: { title: room.title } });
      return { body: { ok: true } };
    },
  },
];

export const retention: TeamFeature = {
  name: "retention",
  schema: SCHEMA,
  routes,
  job: applyRule,
  onEvent(ctx, entry) {
    if (entry.action === "room.deleted" && entry.target) {
      ctx.sql.run(`DELETE FROM retention_rooms WHERE room_id = ?`, entry.target);
    }
  },
};
