import { CURRENT_PLAN, limit } from "../../plans.ts";
import { PASS_TTL_MS } from "../../contract.ts";
import type { DayCounts, TeamUsage } from "../../data.ts";
import { countToday, dayOf } from "../daily.ts";
import type { Route } from "../http.ts";
import { used, type CountedKey } from "../limits.ts";
import type { TeamContext, TeamFeature } from "../types.ts";

const DAY = 24 * 60 * 60 * 1000;
/** A Durable Object may only make so many calls per run; the rest wait for the next. */
const ROOMS_AT_ONCE = 40;

const SCHEMA = [
  [
    // What each room last said about itself. Can be thrown away and measured again.
    `CREATE TABLE room_stats (
      room_id TEXT PRIMARY KEY, bytes INTEGER NOT NULL, used_at INTEGER,
      expires_at INTEGER, checked_at INTEGER NOT NULL)`,
    `CREATE TABLE usage_days (
      day TEXT NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, what))`,
  ],
  [`ALTER TABLE room_stats ADD COLUMN changed_at INTEGER`],
];

/** Asks a room how big it is and when it was used. Null when it does not answer. */
export async function measureRoom(ctx: TeamContext, roomId: string): Promise<{ usedAt: number | null } | null> {
  const about = await ctx.rooms.about(roomId, ctx.teamId).catch(() => null);
  const gone = about !== null && !about.ok && about.status === 410;
  if (!about?.ok && !gone) {
    // Tomorrow is soon enough; keep the last known size until then.
    ctx.sql.run(
      `INSERT INTO room_stats (room_id, bytes, checked_at) VALUES (?, 0, ?)
       ON CONFLICT (room_id) DO UPDATE SET checked_at = excluded.checked_at`,
      roomId,
      ctx.now(),
    );
    return null;
  }
  ctx.sql.run(
    `INSERT OR REPLACE INTO room_stats (room_id, bytes, used_at, changed_at, expires_at, checked_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    roomId,
    about.ok ? about.bytes : 0,
    about.ok ? about.usedAt : null,
    about.ok ? about.changedAt : null,
    about.ok ? about.expiresAt : null,
    ctx.now(),
  );
  return { usedAt: about.ok ? about.usedAt : null };
}

const LIST_WAIT_MS = 1000;

/** Before the list is shown: asks the rooms people were just in when they last changed. */
export async function measureJustUsed(ctx: TeamContext, most = 10): Promise<void> {
  const rooms = ctx.sql.all<{ id: string }>(
    `SELECT r.id FROM rooms r LEFT JOIN room_stats s ON s.room_id = r.id
     WHERE r.opened_at > COALESCE(s.checked_at, 0) - ? AND COALESCE(s.checked_at, 0) < ?
     ORDER BY r.opened_at DESC LIMIT ?`,
    // An open room says so again only when its pass is renewed.
    2 * PASS_TTL_MS,
    ctx.now() - 30_000,
    most,
  );
  if (rooms.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<void>((done) => (timer = setTimeout(done, LIST_WAIT_MS)));
  const asked = Promise.allSettled(rooms.map((room) => measureRoom(ctx, room.id)));
  await Promise.race([asked, enough]);
  clearTimeout(timer);
}

/** Rooms that may have changed since they were measured, longest ago first. */
const DUE = `FROM rooms r LEFT JOIN room_stats s ON s.room_id = r.id
  WHERE s.room_id IS NULL OR s.checked_at = 0 OR r.opened_at > s.checked_at - ${DAY} OR r.link_policy != 'off'`;

/** Measures again whatever was used since, once a day. A team nobody uses is left asleep. */
async function measure(ctx: TeamContext): Promise<number | null> {
  const due = ctx.sql.all<{ id: string; checked_at: number | null }>(
    `SELECT r.id, s.checked_at ${DUE} ORDER BY s.checked_at LIMIT ?`,
    ROOMS_AT_ONCE,
  );
  const old = due.filter((r) => r.checked_at === null || r.checked_at <= ctx.now() - DAY);
  await Promise.all(old.map((r) => measureRoom(ctx, r.id)));
  const next = ctx.sql.all<{ id: string; checked_at: number | null }>(
    `SELECT r.id, s.checked_at ${DUE} ORDER BY s.checked_at LIMIT 1`,
  )[0];
  return next ? Math.max((next.checked_at ?? 0) + DAY, ctx.now() + 1000) : null;
}

function lastDays(ctx: TeamContext, days: number): DayCounts[] {
  const rows = ctx.sql.all<{ day: string; what: string; n: number }>(`SELECT * FROM usage_days`);
  return Array.from({ length: days }, (_, i) => {
    const day = dayOf(ctx.now() - i * DAY);
    const of = (what: string) => rows.find((r) => r.day === day && r.what === what)?.n ?? 0;
    return { day, roomsOpened: of("rooms_opened"), peopleActive: of("people_active"), exports: of("exports") };
  });
}

const COUNTED: CountedKey[] = ["people", "rooms", "invites", "storage"];

const routes: Route[] = [
  {
    method: "GET",
    path: /^usage$/,
    can: "usage.read",
    run({ ctx }) {
      const waiting = ctx.sql.all<{ n: number }>(
        `SELECT COUNT(*) AS n FROM rooms WHERE id NOT IN (SELECT room_id FROM room_stats)`,
      )[0]!.n;
      if (waiting > 0) ctx.wakeAt(ctx.now());
      const body: TeamUsage = {
        limits: COUNTED.map((key) => ({ key, used: used(ctx, key), max: limit(CURRENT_PLAN, key) })),
        measuredAt: ctx.sql.all<{ at: number | null }>(`SELECT MAX(checked_at) AS at FROM room_stats`)[0]!.at,
        waiting,
        largest: ctx.sql.all<TeamUsage["largest"][number]>(
          `SELECT r.id, r.title, s.bytes FROM rooms r JOIN room_stats s ON s.room_id = r.id
           ORDER BY s.bytes DESC, r.id LIMIT 5`,
        ),
        days: lastDays(ctx, 7),
      };
      return { body };
    },
  },
  {
    // Throws the stored sizes away and asks every room again.
    method: "POST",
    path: /^usage\/measure$/,
    can: "usage.read",
    run({ ctx }) {
      ctx.sql.run(`UPDATE room_stats SET checked_at = 0`);
      ctx.wakeAt(ctx.now());
      return { status: 202 };
    },
  },
];

export const usage: TeamFeature = {
  name: "usage",
  schema: SCHEMA,
  routes,
  job: measure,
  onEvent(ctx, entry) {
    if (entry.action === "team.exported") countToday(ctx, "exports");
    // A new room is measured soon, not at the next daily round.
    if (entry.action === "room.added") ctx.wakeAt(ctx.now() + 60_000);
  },
};
