import {
  INVITE_TTL_MS,
  SIGN_IN_LINK_TTL_MS,
  type TeamInvite,
  type TeamSession,
} from "../../contract.ts";
import { can, canAssign, isTeamRole, type TeamRole } from "../../policy.ts";
import {
  hashSecret,
  newId,
  newSecret,
  sessionCookie,
  TeamError,
  text,
  type Route,
} from "../http.ts";
import { endDate } from "./guests.ts";
import { requireSpace } from "../limits.ts";
import { addMember, dropFromRooms, findMember, listMembers, startSession } from "../members.ts";
import { countGuess } from "../proofs.ts";
import type { TeamContext, TeamFeature } from "../types.ts";

type InviteRow = {
  id: string;
  role: TeamRole;
  note: string;
  created_by: string;
  created_at: number;
  expires_at: number;
  max_uses: number;
  uses: number;
  guest_until: number | null;
  cancelled_at: number | null;
};

const openInvites = (ctx: TeamContext, where = "1 = 1", ...params: string[]) =>
  ctx.sql.all<InviteRow>(
    `SELECT * FROM invites WHERE cancelled_at IS NULL AND expires_at > ? AND uses < max_uses AND ${where}
     ORDER BY created_at DESC`,
    ctx.now(),
    ...params,
  );

const toInvite = (row: InviteRow): TeamInvite => ({
  id: row.id,
  role: row.role,
  note: row.note,
  createdBy: row.created_by,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  maxUses: row.max_uses,
  uses: row.uses,
  guestUntil: row.guest_until,
});

/** Says which of the things that end an invite has happened. */
function whyClosed(ctx: TeamContext, token: string): string {
  const row = ctx.sql.all<InviteRow>(`SELECT * FROM invites WHERE token_hash = ?`, hashSecret(token))[0];
  if (!row) return "This invite link isn't complete, or it is very old. Copy the whole link, or ask for a new one.";
  if (row.cancelled_at !== null) return "This invite was cancelled. Ask the person who sent it for a new one.";
  if (row.uses >= row.max_uses) return "This invite has already been used. Ask for a new one.";
  return "This invite has expired. Ask the person who sent it for a new one.";
}

const DAY = 24 * 60 * 60 * 1000;

/** A team must always have an owner, or nobody could manage it again. */
function keepAnOwner(ctx: TeamContext, leavingId: string): void {
  const others = listMembers(ctx).filter((m) => m.role === "owner" && m.id !== leavingId);
  if (others.length === 0) {
    throw new TeamError(409, "Make someone else an owner first.");
  }
}

/** One-time sign-in links by or for someone. They must not outlive a change to either person. */
function forgetSignInLinks(ctx: TeamContext, id: string): void {
  ctx.sql.run(`DELETE FROM sign_in_links WHERE member_id = ? OR created_by = ?`, id, id);
}

/** Closes the invites someone made for roles they may no longer give. */
function cancelInvitesAbove(ctx: TeamContext, id: string, role: TeamRole): void {
  for (const invite of openInvites(ctx, "created_by = ?", id)) {
    if (can(role, "invite.create") && canAssign(role, invite.role)) continue;
    ctx.sql.run(`UPDATE invites SET cancelled_at = ? WHERE id = ?`, ctx.now(), invite.id);
  }
}

async function removeMember(ctx: TeamContext, id: string): Promise<void> {
  ctx.sql.transaction(() => {
    ctx.sql.run(`UPDATE members SET removed_at = ? WHERE id = ?`, ctx.now(), id);
    ctx.sql.run(`DELETE FROM sessions WHERE member_id = ?`, id);
    forgetSignInLinks(ctx, id);
    ctx.sql.run(`DELETE FROM room_grants WHERE member_id = ?`, id);
    ctx.sql.run(
      `UPDATE invites SET cancelled_at = ? WHERE created_by = ? AND cancelled_at IS NULL`,
      ctx.now(),
      id,
    );
  });
  await dropFromRooms(ctx, id);
}

const SCHEMA = [
  [
    `CREATE TABLE members (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
      joined_at INTEGER NOT NULL, last_seen_at INTEGER, removed_at INTEGER,
      passes_from INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE sessions (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, member_id TEXT NOT NULL,
      device TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL)`,
    `CREATE INDEX sessions_member ON sessions(member_id)`,
    `CREATE TABLE sign_in_links (
      token_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
    `CREATE TABLE invites (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
      note TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0)`,
  ],
  [
    `ALTER TABLE members ADD COLUMN ends_at INTEGER`,
    // Set once the rooms were told that a guest's time is up.
    `ALTER TABLE members ADD COLUMN ended_at INTEGER`,
    `ALTER TABLE invites ADD COLUMN guest_until INTEGER`,
    `ALTER TABLE invites ADD COLUMN cancelled_at INTEGER`,
  ],
  [`ALTER TABLE sign_in_links ADD COLUMN created_by TEXT`],
];

const routes: Route[] = [
  {
    method: "GET",
    path: /^members$/,
    can: "member.list",
    tokens: true,
    run: ({ ctx }) => ({ body: { members: listMembers(ctx) } }),
  },
  {
    method: "PATCH",
    path: /^members\/(\w+)$/,
    can: "member",
    async run({ ctx, params, body }, actor) {
      const member = findMember(ctx, params[0]!);
      if (!member) throw new TeamError(404, "That person is not in this team.");
      const self = member.id === actor.id;
      if (body.name !== undefined) {
        if (!self) throw new TeamError(403, "People choose their own name.");
        const name = text(body.name, "Your name", 60);
        ctx.sql.run(`UPDATE members SET name = ? WHERE id = ?`, name, member.id);
        ctx.record(actor, { action: "member.renamed", target: member.id, detail: { from: member.name, to: name } });
      }
      if (body.role !== undefined && body.role !== member.role) {
        const role = body.role;
        if (!isTeamRole(role)) throw new TeamError(400, "Unknown role.");
        if (
          !can(actor.role, "member.manage") ||
          !canAssign(actor.role, member.role) ||
          !canAssign(actor.role, role)
        ) {
          throw new TeamError(403, "Your role can't make that change.");
        }
        if (member.role === "owner") keepAnOwner(ctx, member.id);
        // An end date belongs to being a guest.
        ctx.sql.transaction(() => {
          ctx.sql.run(`UPDATE members SET role = ?, ends_at = NULL WHERE id = ?`, role, member.id);
          forgetSignInLinks(ctx, member.id);
          cancelInvitesAbove(ctx, member.id, role);
        });
        ctx.record(actor, {
          action: "member.role_changed",
          target: member.id,
          detail: { name: member.name, from: member.role, to: role },
        });
        // Their open rooms reconnect with what the new role allows.
        await dropFromRooms(ctx, member.id);
      }
      return { body: { member: findMember(ctx, member.id) } };
    },
  },
  {
    // Removing yourself is leaving.
    method: "DELETE",
    path: /^members\/(\w+)$/,
    can: "member",
    async run({ request, ctx, params }, actor) {
      const member = findMember(ctx, params[0]!);
      if (!member) throw new TeamError(404, "That person is not in this team.");
      const self = member.id === actor.id;
      if (!self && !(can(actor.role, "member.manage") && canAssign(actor.role, member.role))) {
        throw new TeamError(403, "Your role can't remove this person.");
      }
      if (member.role === "owner") keepAnOwner(ctx, member.id);
      await removeMember(ctx, member.id);
      ctx.record(actor, {
        action: self ? "member.left" : "member.removed",
        target: member.id,
        detail: { name: member.name, role: member.role },
      });
      return {
        body: { ok: true },
        headers: self ? { "set-cookie": sessionCookie(request, ctx.teamId, "", 0) } : {},
      };
    },
  },

  {
    method: "GET",
    path: /^invites$/,
    can: "member",
    run({ ctx }, actor) {
      const rows = can(actor.role, "invite.list")
        ? openInvites(ctx)
        : openInvites(ctx, "created_by = ?", actor.id);
      return { body: { invites: rows.map(toInvite) } };
    },
  },
  {
    method: "POST",
    path: /^invites$/,
    can: "invite.create",
    run({ ctx, body }, actor) {
      const role = body.role ?? "member";
      if (!isTeamRole(role)) throw new TeamError(400, "Unknown role.");
      if (!canAssign(actor.role, role)) {
        throw new TeamError(403, "You can't invite someone to a role above yours.");
      }
      // A link can be passed on, so it never makes an owner.
      if (role === "owner") throw new TeamError(400, "Invite them as an admin, then make them an owner.");
      requireSpace(ctx, "invites");
      const uses = Number(body.maxUses ?? 1);
      // A shared link that makes admins is too easy to pass on.
      const most = role === "admin" ? 1 : 50;
      if (!Number.isInteger(uses) || uses < 1 || uses > most) {
        throw new TeamError(400, `This invite can be used 1 to ${most} times.`);
      }
      const days = Number(body.days ?? INVITE_TTL_MS / DAY);
      if (!Number.isInteger(days) || days < 1 || days > 90) {
        throw new TeamError(400, "An invite can stay open for 1 to 90 days.");
      }
      const now = ctx.now();
      const guestUntil = role === "guest" ? endDate(body.guestUntil ?? null, now) : null;
      const expiresAt = Math.min(now + days * DAY, guestUntil ?? Infinity);
      const token = newSecret();
      const id = newId("i");
      // Closed invites are kept for a while only to say why they stopped.
      ctx.sql.run(`DELETE FROM invites WHERE expires_at < ?`, now - 90 * DAY);
      const note = body.note ? text(body.note, "The note", 80) : "";
      ctx.sql.run(
        `INSERT INTO invites (id, token_hash, role, note, created_by, created_at, expires_at, max_uses, guest_until)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        hashSecret(token),
        role,
        note,
        actor.id,
        now,
        expiresAt,
        uses,
        guestUntil,
      );
      ctx.record(actor, { action: "invite.created", target: id, detail: { role, note, maxUses: uses } });
      // The token is shown once. Only its hash is kept.
      return { status: 201, body: { id, token, role, expiresAt } };
    },
  },
  {
    method: "DELETE",
    path: /^invites\/(\w+)$/,
    can: "member",
    run({ ctx, params }, actor) {
      const row = openInvites(ctx, "id = ?", params[0]!)[0];
      if (!row || (row.created_by !== actor.id && !can(actor.role, "invite.list"))) {
        throw new TeamError(404, "That invite is no longer open.");
      }
      ctx.sql.run(`UPDATE invites SET cancelled_at = ? WHERE id = ?`, ctx.now(), row.id);
      ctx.record(actor, { action: "invite.cancelled", target: row.id, detail: { role: row.role, note: row.note } });
      return { body: { ok: true } };
    },
  },
  {
    method: "POST",
    path: /^join$/,
    can: "anyone",
    run({ request, ctx, body }) {
      const token = String(body.token ?? "");
      const invite = openInvites(ctx, "token_hash = ?", hashSecret(token))[0];
      countGuess(ctx, "invite", Boolean(invite));
      if (!invite) throw new TeamError(404, whyClosed(ctx, token));
      const team = ctx.sql.all<{ name: string }>(`SELECT name FROM team`)[0]!;
      // Without a name this only shows what the invite is for.
      if (body.name === undefined) {
        return { body: { team: team.name, role: invite.role, guestUntil: invite.guest_until } };
      }
      const name = text(body.name, "Your name", 60);
      const member = ctx.sql.transaction(() => {
        ctx.sql.run(`UPDATE invites SET uses = uses + 1 WHERE id = ?`, invite.id);
        return addMember(ctx, name, invite.role, invite.guest_until);
      });
      ctx.record(member, {
        action: "member.joined",
        target: member.id,
        detail: { name, role: invite.role, invite: invite.id },
      });
      return {
        status: 201,
        body: { member, team: team.name },
        headers: { "set-cookie": startSession(ctx, request, member.id) },
      };
    },
  },

  {
    method: "GET",
    path: /^sessions$/,
    can: "member",
    run({ ctx }, actor) {
      const sessions = ctx.sql
        .all<{ id: string; device: string; created_at: number; last_seen_at: number; expires_at: number }>(
          `SELECT * FROM sessions WHERE member_id = ? AND expires_at > ? ORDER BY last_seen_at DESC`,
          actor.id,
          ctx.now(),
        )
        .map(
          (s): TeamSession => ({
            id: s.id,
            device: s.device,
            createdAt: s.created_at,
            lastSeenAt: s.last_seen_at,
            expiresAt: s.expires_at,
            current: s.id === actor.sessionId,
          }),
        );
      return { body: { sessions } };
    },
  },
  {
    method: "DELETE",
    path: /^sessions\/(\w+)$/,
    can: "member",
    async run({ request, ctx, params }, actor) {
      const id = params[0] === "current" ? (actor.sessionId ?? "") : params[0]!;
      const ended = ctx.sql.all<{ device: string }>(
        `DELETE FROM sessions WHERE id = ? AND member_id = ? RETURNING device`,
        id,
        actor.id,
      )[0];
      if (!ended) throw new TeamError(404, "That device is already signed out.");
      ctx.record(actor, { action: "session.ended", target: actor.id, detail: { device: ended.device } });
      // Closes rooms open on that device. Other devices come back by themselves with a new pass.
      await dropFromRooms(ctx, actor.id);
      return {
        body: { ok: true },
        headers:
          id === actor.sessionId
            ? { "set-cookie": sessionCookie(request, ctx.teamId, "", 0) }
            : {},
      };
    },
  },
  {
    // Your own: every device but this one. Someone else's: all of them.
    method: "DELETE",
    path: /^members\/(\w+)\/sessions$/,
    can: "member",
    async run({ ctx, params }, actor) {
      const member = findMember(ctx, params[0]!);
      if (!member) throw new TeamError(404, "That person is not in this team.");
      const self = member.id === actor.id;
      if (!self && !(can(actor.role, "member.manage") && canAssign(actor.role, member.role))) {
        throw new TeamError(403, "Your role can't sign this person out.");
      }
      const ended = ctx.sql.all(
        `DELETE FROM sessions WHERE member_id = ? AND id <> ? RETURNING id`,
        member.id,
        actor.sessionId ?? "",
      ).length;
      forgetSignInLinks(ctx, member.id);
      ctx.record(actor, { action: "session.ended", target: member.id, detail: { name: member.name, devices: ended } });
      await dropFromRooms(ctx, member.id);
      return { body: { ended } };
    },
  },
  {
    // A one-time link: for your own other device, or for someone locked out.
    method: "POST",
    path: /^sign-in-links$/,
    can: "member",
    run({ ctx, body }, actor) {
      const member = findMember(ctx, String(body.memberId ?? actor.id));
      if (!member) throw new TeamError(404, "That person is not in this team.");
      const self = member.id === actor.id;
      if (!self && !(can(actor.role, "member.manage") && canAssign(actor.role, member.role))) {
        throw new TeamError(403, "Your role can't do that for this person.");
      }
      const token = newSecret();
      const expiresAt = ctx.now() + SIGN_IN_LINK_TTL_MS;
      ctx.sql.run(`DELETE FROM sign_in_links WHERE member_id = ? OR expires_at <= ?`, member.id, ctx.now());
      ctx.sql.run(
        `INSERT INTO sign_in_links (token_hash, member_id, expires_at, created_by) VALUES (?, ?, ?, ?)`,
        hashSecret(token),
        member.id,
        expiresAt,
        actor.id,
      );
      ctx.record(actor, { action: "sign_in_link.created", target: member.id, detail: { name: member.name } });
      return { status: 201, body: { token, expiresAt } };
    },
  },
  {
    method: "POST",
    path: /^sign-in$/,
    can: "anyone",
    run({ request, ctx, body }) {
      const hash = hashSecret(String(body.token ?? ""));
      const row = ctx.sql.all<{ member_id: string }>(
        `SELECT member_id FROM sign_in_links WHERE token_hash = ? AND expires_at > ?`,
        hash,
        ctx.now(),
      )[0];
      const member = row && findMember(ctx, row.member_id);
      countGuess(ctx, "sign-in link", Boolean(member));
      if (!member) throw new TeamError(404, "This sign-in link has been used or has expired.");
      ctx.sql.run(`DELETE FROM sign_in_links WHERE token_hash = ?`, hash);
      ctx.record(member, { action: "member.signed_in", target: member.id, detail: { with: "link" } });
      return {
        body: { member },
        headers: { "set-cookie": startSession(ctx, request, member.id) },
      };
    },
  },
];

export const people: TeamFeature = { name: "people", schema: SCHEMA, routes };
