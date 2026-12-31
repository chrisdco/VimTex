import {
  LINK_POLICIES,
  linksWider,
  PASS_TTL_MS,
  NEW_EDIT_KEY,
  QUIET_MS,
  type LinkPolicy,
  type RoomPass,
  type TeamRoom,
} from "../../contract.ts";
import { ROOM_HEADERS } from "../../../collab-contract.ts";
import { signPass } from "../../pass.ts";
import { can, isRoomAccess, roomAccessFor, type RoomAccess } from "../../policy.ts";
import { newId, TeamError, text, type Route } from "../http.ts";
import { countFirstToday } from "../daily.ts";
import { withRoomPlace } from "../limits.ts";
import { measureJustUsed } from "./usage.ts";
import { recheckLinks } from "../links.ts";
import { dropFromRooms, findMember, listMembers, sendDrops } from "../members.ts";
import type { Actor, RoomResult, TeamContext, TeamFeature } from "../types.ts";

export type RoomRow = {
  id: string;
  title: string;
  default_access: RoomAccess;
  link_policy: LinkPolicy;
  added_by: string;
  added_at: number;
  opened_at: number | null;
  changed_at: number | null;
  added_by_name: string;
};

const ROOMS = `SELECT rooms.*, (SELECT name FROM members WHERE id = added_by) AS added_by_name,
  (SELECT changed_at FROM room_stats WHERE room_id = rooms.id) AS changed_at FROM rooms`;
/** How often opening a restricted room through one's role is written in the log. */
const ROLE_OPEN_EVERY = 12 * 60 * 60 * 1000;

function linkPolicy(ctx: TeamContext, value: unknown): LinkPolicy {
  if (!LINK_POLICIES.includes(value as LinkPolicy)) throw new TeamError(400, "Unknown link setting.");
  if (linksWider(value as LinkPolicy, ctx.settings().maxLinkPolicy)) {
    throw new TeamError(403, "This team does not allow links that open that much.");
  }
  return value as LinkPolicy;
}

function must<T extends RoomResult>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new TeamError(result.status, result.error);
  return result as Extract<T, { ok: true }>;
}

export function accessOf(ctx: TeamContext, actor: Pick<Actor, "id" | "role">, room: RoomRow): RoomAccess {
  const grant = ctx.sql.all<{ access: RoomAccess }>(
    `SELECT access FROM room_grants WHERE room_id = ? AND member_id = ?`,
    room.id,
    actor.id,
  )[0];
  return roomAccessFor(actor.role, room.default_access, grant?.access ?? null);
}

/** The room if this person may see it. Otherwise it looks as if it isn't there. */
export function findRoom(
  ctx: TeamContext,
  actor: Pick<Actor, "id" | "role">,
  id: string,
): { row: RoomRow; access: "view" | "edit" } {
  const row = ctx.sql.all<RoomRow>(`${ROOMS} WHERE id = ?`, id)[0];
  const access = row ? accessOf(ctx, actor, row) : "none";
  if (!row || access === "none") throw new TeamError(404, "That room is not in this team.");
  return { row, access };
}

/** Admins may manage a room, and so may whoever added it, for as long as they can edit it. */
export function mayManageRoom(actor: Actor, row: RoomRow, access: RoomAccess): boolean {
  if (can(actor.role, "room.manage")) return true;
  return actor.role === "member" && row.added_by === actor.id && access === "edit";
}

function toRoom(row: RoomRow, access: RoomAccess): TeamRoom {
  return {
    id: row.id,
    title: row.title,
    defaultAccess: row.default_access,
    linkPolicy: row.link_policy,
    access,
    addedBy: row.added_by,
    addedByName: row.added_by_name,
    addedAt: row.added_at,
    openedAt: row.opened_at,
    changedAt: row.changed_at,
  };
}

export function listRooms(ctx: TeamContext, actor: Actor): TeamRoom[] {
  return ctx.sql
    .all<RoomRow>(`${ROOMS} ORDER BY COALESCE(opened_at, added_at) DESC, id`)
    .map((row) => toRoom(row, accessOf(ctx, actor, row)))
    .filter((room) => room.access !== "none");
}

/** An owner or admin can open a room nobody shared with them. That is never silent. */
function noteRoleOpen(ctx: TeamContext, actor: Actor, row: RoomRow): void {
  if (accessOf(ctx, { id: actor.id, role: "member" }, row) !== "none") return;
  const action = "room.opened_by_role";
  const logged = ctx.sql.all(
    `SELECT id FROM audit WHERE at > ? AND action = ? AND target = ? AND actor_id = ? LIMIT 1`,
    ctx.now() - ROLE_OPEN_EVERY,
    action,
    row.id,
    actor.id,
  );
  if (logged.length > 0) return;
  ctx.record(actor, { action, target: row.id, detail: { title: row.title, role: actor.role } });
}

/** The note's text. A token's reads go in the log, at most once an hour for each room. */
export async function readRoom(
  ctx: TeamContext,
  actor: Actor,
  id: string,
): Promise<{ id: string; title: string; text: string }> {
  const { row } = findRoom(ctx, actor, id);
  const { text } = must(await ctx.rooms.readText(row.id, ctx.teamId));
  if (actor.scopes) {
    const action = "room.read_by_token";
    const logged = ctx.sql.all(
      `SELECT id FROM audit WHERE at > ? AND action = ? AND target = ? AND actor_name = ? LIMIT 1`,
      ctx.now() - 60 * 60 * 1000,
      action,
      row.id,
      actor.name,
    );
    if (logged.length === 0) {
      ctx.record(actor, { action, target: row.id, detail: { title: row.title } });
    }
  } else {
    noteRoleOpen(ctx, actor, row);
  }
  return { id: row.id, title: row.title, text };
}

function managed(ctx: TeamContext, actor: Actor, id: string): RoomRow {
  const { row, access } = findRoom(ctx, actor, id);
  if (!mayManageRoom(actor, row, access)) {
    throw new TeamError(403, "Only an admin or the person who added this room can change it.");
  }
  return row;
}

const ONE = /^rooms\/([a-zA-Z0-9_-]{4,64})$/;
const under = (name: string) => new RegExp(`^rooms/([a-zA-Z0-9_-]{4,64})/${name}$`);

const SCHEMA = [
  [
    `CREATE TABLE rooms (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, default_access TEXT NOT NULL,
      link_policy TEXT NOT NULL, added_by TEXT NOT NULL, added_at INTEGER NOT NULL,
      opened_at INTEGER)`,
    `CREATE TABLE room_grants (
      room_id TEXT NOT NULL, member_id TEXT NOT NULL, access TEXT NOT NULL,
      PRIMARY KEY (room_id, member_id))`,
    `CREATE TABLE room_opens (
      room_id TEXT NOT NULL, member_id TEXT NOT NULL, at INTEGER NOT NULL,
      PRIMARY KEY (room_id, member_id))`,
    `CREATE TABLE pending_drops (
      room_id TEXT NOT NULL, member_id TEXT NOT NULL, at INTEGER NOT NULL,
      tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (room_id, member_id))`,
  ],
];

const routes: Route[] = [
  {
    method: "GET",
    path: /^rooms$/,
    can: "room.list",
    tokens: true,
    async run({ ctx }, actor) {
      await measureJustUsed(ctx);
      return { body: { rooms: listRooms(ctx, actor) } };
    },
  },
  {
    method: "POST",
    path: /^rooms$/,
    can: "room.add",
    tokens: true,
    async run({ ctx, body }, actor) {
      // Without an id this makes a new room, with `text` in it.
      const fresh = body.roomId === undefined;
      const id = fresh ? newId("r") : String(body.roomId);
      if (!/^[a-zA-Z0-9_-]{4,64}$/.test(id)) throw new TeamError(400, "Invalid room id.");
      // Otherwise an old edit link would give a reader edit access again.
      if (ctx.sql.all(`SELECT id FROM rooms WHERE id = ?`, id).length > 0) {
        throw new TeamError(409, "This room is already in this team.");
      }
      // Or the trash would later delete a room people are using.
      if (ctx.sql.all(`SELECT room_id FROM trash WHERE room_id = ?`, id).length > 0) {
        throw new TeamError(409, "This room is in the team's trash. Restore it from there.");
      }
      // A room added while the team goes would belong to nobody.
      if (ctx.sql.all(`SELECT 1 FROM team_deletion`).length > 0) {
        throw new TeamError(409, "This team is waiting to be deleted, so it takes no new rooms.");
      }
      const title = text(body.title, "The title", 120);
      const settings = ctx.settings();
      const policy = linkPolicy(ctx, body.linkPolicy ?? settings.defaultLinkPolicy);
      if (fresh && body.text !== undefined && typeof body.text !== "string") {
        throw new TeamError(400, "The text must be a string.");
      }
      const { teamId } = ctx;
      await withRoomPlace(ctx, async () => {
        must(
          fresh
            ? await ctx.rooms.create(id, { teamId, text: String(body.text ?? ""), linkPolicy: policy })
            : await ctx.rooms.attach(id, {
                teamId,
                edit: String(body.edit ?? ""),
                owner: String(body.owner ?? ""),
                linkPolicy: policy,
              }),
        );
        ctx.sql.run(
          `INSERT OR IGNORE INTO rooms (id, title, default_access, link_policy, added_by, added_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          id,
          title,
          settings.defaultRoomAccess,
          policy,
          actor.id,
          ctx.now(),
        );
      });
      // Adding a room must not lock out the person who added it.
      ctx.sql.run(
        `INSERT OR REPLACE INTO room_grants (room_id, member_id, access) VALUES (?, ?, 'edit')`,
        id,
        actor.id,
      );
      recheckLinks(ctx, id);
      ctx.record(actor, { action: "room.added", target: id, detail: { title, linkPolicy: policy } });
      const { row, access } = findRoom(ctx, actor, id);
      return { status: 201, body: { room: toRoom(row, access) } };
    },
  },
  {
    method: "GET",
    path: ONE,
    can: "room.list",
    run({ ctx, params }, actor) {
      const { row, access } = findRoom(ctx, actor, params[0]!);
      const manage = mayManageRoom(actor, row, access);
      const grants = manage
        ? ctx.sql.all(`SELECT member_id AS memberId, access FROM room_grants WHERE room_id = ?`, row.id)
        : [];
      return { body: { room: toRoom(row, access), canManage: manage, grants } };
    },
  },
  {
    method: "PATCH",
    path: ONE,
    can: "room.list",
    async run({ ctx, params, body }, actor) {
      const row = managed(ctx, actor, params[0]!);
      if (body.title !== undefined) {
        const title = text(body.title, "The title", 120);
        ctx.sql.run(`UPDATE rooms SET title = ? WHERE id = ?`, title, row.id);
        ctx.record(actor, { action: "room.renamed", target: row.id, detail: { from: row.title, to: title } });
      }
      if (body.linkPolicy !== undefined && body.linkPolicy !== row.link_policy) {
        const policy = linkPolicy(ctx, body.linkPolicy);
        must(await ctx.rooms.setLinkPolicy(row.id, ctx.teamId, policy));
        ctx.sql.run(`UPDATE rooms SET link_policy = ? WHERE id = ?`, policy, row.id);
        recheckLinks(ctx, row.id);
        ctx.record(actor, {
          action: "room.links_changed",
          target: row.id,
          detail: { title: row.title, from: row.link_policy, to: policy },
        });
      }
      if (body.defaultAccess !== undefined && body.defaultAccess !== row.default_access) {
        if (!isRoomAccess(body.defaultAccess)) throw new TeamError(400, "Unknown access.");
        ctx.sql.run(`UPDATE rooms SET default_access = ? WHERE id = ?`, body.defaultAccess, row.id);
        ctx.record(actor, {
          action: "room.access_changed",
          target: row.id,
          detail: { title: row.title, from: row.default_access, to: body.defaultAccess },
        });
        await Promise.all(
          listMembers(ctx)
            .filter((m) => m.role === "member")
            .map((m) => dropFromRooms(ctx, m.id, row.id)),
        );
      }
      if (body.grant !== undefined) {
        const grant = body.grant as { memberId?: unknown; access?: unknown } | null;
        const member = findMember(ctx, String(grant?.memberId ?? ""));
        if (!member) throw new TeamError(404, "That person is not in this team.");
        if (!isRoomAccess(grant?.access)) throw new TeamError(400, "Unknown access.");
        if (grant.access === "none") {
          ctx.sql.run(`DELETE FROM room_grants WHERE room_id = ? AND member_id = ?`, row.id, member.id);
        } else {
          ctx.sql.run(
            `INSERT OR REPLACE INTO room_grants (room_id, member_id, access) VALUES (?, ?, ?)`,
            row.id,
            member.id,
            grant.access,
          );
        }
        ctx.record(actor, {
          action: "room.shared",
          target: row.id,
          detail: { title: row.title, name: member.name, access: grant.access },
        });
        await dropFromRooms(ctx, member.id, row.id);
      }
      return { body: { ok: true } };
    },
  },
  {
    // Back to an ordinary room. The person who does it gets the new edit link.
    method: "DELETE",
    path: ONE,
    can: "room.list",
    async run({ ctx, params, request }, actor) {
      const row = managed(ctx, actor, params[0]!);
      // The browser keeps a key before it asks, or a lost answer would lock everyone out.
      const asked = request.headers.get(ROOM_HEADERS.edit) ?? "";
      const key = NEW_EDIT_KEY.test(asked) ? asked : undefined;
      const { edit } = must(await ctx.rooms.detach(row.id, ctx.teamId, key));
      ctx.sql.transaction(() => {
        ctx.sql.run(`DELETE FROM rooms WHERE id = ?`, row.id);
        for (const table of ["room_grants", "room_opens", "pending_drops", "room_stats", "trash"]) {
          ctx.sql.run(`DELETE FROM ${table} WHERE room_id = ?`, row.id);
        }
      });
      ctx.record(actor, { action: "room.removed", target: row.id, detail: { title: row.title } });
      return { body: { roomId: row.id, edit } };
    },
  },
  {
    method: "POST",
    path: under("pass"),
    can: "room.list",
    run({ ctx, params }, actor) {
      const { row, access } = findRoom(ctx, actor, params[0]!);
      const now = ctx.now();
      const { passes_from } = ctx.sql.all<{ passes_from: number }>(
        `SELECT passes_from FROM members WHERE id = ?`,
        actor.id,
      )[0]!;
      const issued = Math.max(now, passes_from);
      noteRoleOpen(ctx, actor, row);
      ctx.sql.run(
        `INSERT OR REPLACE INTO room_opens (room_id, member_id, at) VALUES (?, ?, ?)`,
        row.id,
        actor.id,
        now,
      );
      const pass = signPass(
        { t: ctx.teamId, r: row.id, m: actor.id, n: actor.name, a: access, i: issued, e: now + PASS_TTL_MS },
        ctx.secret,
      );
      if (now - (row.opened_at ?? 0) > PASS_TTL_MS) {
        countFirstToday(ctx, "rooms_opened", row.opened_at);
        ctx.sql.run(`UPDATE rooms SET opened_at = ? WHERE id = ?`, now, row.id);
        // Search reads the note again once the room is quiet.
        ctx.wakeAt(now + QUIET_MS);
      }
      const guest = actor.role === "guest";
      return { body: { pass, access, expiresAt: now + PASS_TTL_MS, guest } satisfies RoomPass };
    },
  },
  {
    method: "GET",
    path: under("text"),
    can: "room.read",
    tokens: true,
    run: async ({ ctx, params }, actor) => ({ body: await readRoom(ctx, actor, params[0]!) }),
  },
  {
    // Old links stop, so this is also how to undo a link sent to the wrong place.
    method: "POST",
    path: under("links"),
    can: "room.list",
    async run({ ctx, params }, actor) {
      const row = managed(ctx, actor, params[0]!);
      if (row.link_policy === "off") throw new TeamError(409, "Links are off for this room.");
      const { edit, view } = must(await ctx.rooms.newLinks(row.id, ctx.teamId));
      ctx.record(actor, { action: "room.links_replaced", target: row.id, detail: { title: row.title } });
      return { body: { view, ...(row.link_policy === "edit" ? { edit } : {}) } };
    },
  },
];

export const rooms: TeamFeature = { name: "rooms", schema: SCHEMA, routes, job: sendDrops };
