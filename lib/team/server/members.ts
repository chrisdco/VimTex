/** Reads and writes about people that more than one route needs. */
import { SESSION_TTL_MS, TEAM_LIMITS, type TeamMember } from "../contract.ts";
import type { TeamRole } from "../policy.ts";
import { deviceName, hashSecret, newId, newSecret, sessionCookie, TeamError } from "./http.ts";
import type { TeamContext } from "./types.ts";

type Row = {
  id: string;
  name: string;
  role: TeamRole;
  joined_at: number;
  last_seen_at: number | null;
};

export function toMember(row: Row): TeamMember {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    joinedAt: row.joined_at,
    lastSeenAt: row.last_seen_at,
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

export function addMember(ctx: TeamContext, name: string, role: TeamRole): TeamMember {
  if (listMembers(ctx).length >= TEAM_LIMITS.members) {
    throw new TeamError(409, `This team is full (${TEAM_LIMITS.members} people).`);
  }
  const member = { id: newId("m"), name, role, joinedAt: ctx.now(), lastSeenAt: ctx.now() };
  ctx.sql.run(
    `INSERT INTO members (id, name, role, joined_at, last_seen_at) VALUES (?, ?, ?, ?, ?)`,
    member.id,
    name,
    role,
    member.joinedAt,
    member.lastSeenAt,
  );
  return member;
}

/** Signs a member in on this browser and returns the Set-Cookie value. */
export function startSession(ctx: TeamContext, request: Request, memberId: string): string {
  const token = newSecret();
  const now = ctx.now();
  ctx.sql.transaction(() => {
    ctx.sql.run(`DELETE FROM sessions WHERE expires_at <= ?`, now);
    ctx.sql.run(
      `DELETE FROM sessions WHERE member_id = ? AND id NOT IN
       (SELECT id FROM sessions WHERE member_id = ? ORDER BY last_seen_at DESC LIMIT ?)`,
      memberId,
      memberId,
      TEAM_LIMITS.sessionsPerMember - 1,
    );
    ctx.sql.run(
      `INSERT INTO sessions (id, token_hash, member_id, device, created_at, last_seen_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      newId("s"),
      hashSecret(token),
      memberId,
      deviceName(request),
      now,
      now,
      now + SESSION_TTL_MS,
    );
  });
  return sessionCookie(request, ctx.teamId, token, SESSION_TTL_MS);
}

/** Closes the member's open rooms and refuses passes they still hold. */
export async function dropFromRooms(
  ctx: TeamContext,
  memberId: string,
  roomIds?: string[],
): Promise<void> {
  const ids =
    roomIds ?? ctx.sql.all<{ id: string }>(`SELECT id FROM rooms`).map((r) => r.id);
  await Promise.all(ids.map((id) => ctx.rooms.dropMember(id, ctx.teamId, memberId)));
}
