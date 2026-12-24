/** Reads and writes about people that more than one route needs. */
import { SESSION_TTL_MS, SSO_SESSION_TTL_MS, type TeamMember } from "../contract.ts";
import { CURRENT_PLAN, limit } from "../plans.ts";
import type { TeamRole } from "../policy.ts";
import { countFirstToday } from "./daily.ts";
import { deviceName, hashSecret, newId, newSecret, sessionCookie, TeamError } from "./http.ts";
import { requireSpace } from "./limits.ts";
import type { TeamContext } from "./types.ts";

type Row = {
  id: string;
  name: string;
  role: TeamRole;
  joined_at: number;
  last_seen_at: number | null;
  ends_at: number | null;
};

export function toMember(row: Row): TeamMember {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    joinedAt: row.joined_at,
    lastSeenAt: row.last_seen_at,
    endsAt: row.ends_at,
  };
}

export function listMembers(ctx: TeamContext): TeamMember[] {
  return ctx.sql
    .all<Row>(`SELECT * FROM members WHERE removed_at IS NULL ORDER BY joined_at, id`)
    .map(toMember);
}

export function findMember(ctx: TeamContext, id: string): TeamMember | null {
  const row = ctx.sql.all<Row>(
    `SELECT * FROM members WHERE id = ? AND removed_at IS NULL`,
    id,
  )[0];
  return row ? toMember(row) : null;
}

export function addMember(
  ctx: TeamContext,
  name: string,
  role: TeamRole,
  endsAt: number | null = null,
): TeamMember {
  requireSpace(ctx, "people");
  const member = { id: newId("m"), name, role, joinedAt: ctx.now(), lastSeenAt: ctx.now(), endsAt };
  ctx.sql.run(
    `INSERT INTO members (id, name, role, joined_at, last_seen_at, ends_at) VALUES (?, ?, ?, ?, ?, ?)`,
    member.id,
    name,
    role,
    member.joinedAt,
    member.lastSeenAt,
    endsAt,
  );
  if (endsAt !== null) ctx.wakeAt(endsAt);
  countFirstToday(ctx, "people_active", null);
  return member;
}

/** Refuses a guest whose time is up, with a sentence they can act on. */
export function mustNotHaveEnded(ctx: TeamContext, memberId: string): void {
  const endsAt = findMember(ctx, memberId)?.endsAt ?? null;
  if (endsAt === null || endsAt > ctx.now()) return;
  throw new TeamError(
    403,
    "Your guest access to this team has ended. If you still need it, ask the person who invited you to extend it.",
  );
}

/**
 * Signs a member in on this browser and returns the Set-Cookie value. After a
 * sign-in with the team's own service the session ends within a day.
 */
export function startSession(
  ctx: TeamContext,
  request: Request,
  memberId: string,
  bySso = false,
): string {
  const token = newSecret();
  const now = ctx.now();
  const ttl = bySso ? SSO_SESSION_TTL_MS : SESSION_TTL_MS;
  ctx.sql.transaction(() => {
    ctx.sql.run(`DELETE FROM sessions WHERE expires_at <= ?`, now);
    ctx.sql.run(
      `DELETE FROM sessions WHERE member_id = ? AND id NOT IN
       (SELECT id FROM sessions WHERE member_id = ? ORDER BY last_seen_at DESC LIMIT ?)`,
      memberId,
      memberId,
      (limit(CURRENT_PLAN, "devices") ?? 100) - 1,
    );
    ctx.sql.run(
      `INSERT INTO sessions (id, token_hash, member_id, device, created_at, last_seen_at, expires_at, sso_until)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      newId("s"),
      hashSecret(token),
      memberId,
      deviceName(request),
      now,
      now,
      now + ttl,
      bySso ? now + ttl : 0,
    );
  });
  return sessionCookie(request, ctx.teamId, token, ttl);
}

/** A Durable Object may only make so many calls per request; the rest wait for the job. */
const DROPS_AT_ONCE = 40;

/** Writes down whom the rooms must be told about. Call sendDrops after the transaction. */
export function noteDrop(ctx: TeamContext, memberId: string, roomId?: string): void {
  const at = ctx.now();
  // The next pass is dated after this moment, even within the same millisecond.
  ctx.sql.run(`UPDATE members SET passes_from = ? WHERE id = ?`, at + 1, memberId);
  // Only rooms they were given a pass for can have them inside.
  ctx.sql.run(
    `INSERT OR REPLACE INTO pending_drops (room_id, member_id, at)
     SELECT room_id, member_id, ? FROM room_opens WHERE member_id = ? AND (? = '' OR room_id = ?)`,
    at,
    memberId,
    roomId ?? "",
    roomId ?? "",
  );
}

/**
 * Closes the member's open rooms and refuses passes they still hold. Written
 * down first, so a room that can't be reached now is told later.
 */
export async function dropFromRooms(
  ctx: TeamContext,
  memberId: string,
  roomId?: string,
): Promise<void> {
  ctx.sql.transaction(() => noteDrop(ctx, memberId, roomId));
  const next = await sendDrops(ctx);
  if (next !== null) ctx.wakeAt(next);
}

/** Tells rooms about people who lost access. Also runs as a job until all are told. */
export async function sendDrops(ctx: TeamContext): Promise<number | null> {
  const rows = ctx.sql.all<{ room_id: string; member_id: string; at: number }>(
    `SELECT * FROM pending_drops ORDER BY tries, at LIMIT ?`,
    DROPS_AT_ONCE,
  );
  await Promise.all(
    rows.map(async (row) => {
      const done = await ctx.rooms
        .dropMember(row.room_id, ctx.teamId, row.member_id, row.at)
        .catch(() => false);
      ctx.sql.run(
        done
          ? `DELETE FROM pending_drops WHERE room_id = ? AND member_id = ? AND at = ?`
          : `UPDATE pending_drops SET tries = tries + 1 WHERE room_id = ? AND member_id = ? AND at = ?`,
        row.room_id,
        row.member_id,
        row.at,
      );
    }),
  );
  const left = ctx.sql.all<{ tries: number }>(`SELECT MIN(tries) AS tries FROM pending_drops`)[0]?.tries;
  if (left == null) return null;
  return ctx.now() + Math.min(1000 * 2 ** left, 60 * 60 * 1000);
}
