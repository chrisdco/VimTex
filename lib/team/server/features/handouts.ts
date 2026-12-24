/**
 * One copy of a text for each student. A copy is an ordinary team room that only
 * its student and whoever handed it out are named in; owners and admins can open
 * every room anyway.
 *
 * Who gets a copy is written down first, and the rooms are made after that, a few
 * at a time. So a class of 100 is no longer a request than a class of 3, and a
 * stop halfway is picked up by the job.
 */
import { HANDOUT_PEOPLE_MAX, HANDOUT_TITLE_MAX, type Handout, type HandoutCopy } from "../../handouts.ts";
import { LIBRARY_LIMITS } from "../../library.ts";
import { CURRENT_PLAN, limit } from "../../plans.ts";
import { can } from "../../policy.ts";
import { newId, TeamError, text, type Route } from "../http.ts";
import { requireSpace, used, withRoomPlace } from "../limits.ts";
import { findMember, noteDrop, sendDrops } from "../members.ts";
import type { Actor, TeamContext, TeamFeature } from "../types.ts";
import { measureJustUsed } from "./usage.ts";

/** A Durable Object may only make so many calls per run; the rest wait for the next. */
const COPIES_AT_ONCE = 20;
const RETRY_MS = 60_000;

const SCHEMA = [
  [
    `CREATE TABLE handouts (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, text TEXT NOT NULL,
      made_by TEXT NOT NULL, made_at INTEGER NOT NULL, due_at INTEGER)`,
    `CREATE TABLE handout_copies (
      handout_id TEXT NOT NULL, member_id TEXT NOT NULL, room_id TEXT NOT NULL,
      made_at INTEGER, next_try INTEGER NOT NULL DEFAULT 0,
      due_at INTEGER, closed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (handout_id, member_id))`,
    `CREATE INDEX handout_copies_room ON handout_copies (room_id)`,
  ],
];

type HandoutRow = {
  id: string;
  title: string;
  text: string;
  made_by: string;
  made_by_name: string;
  made_at: number;
  due_at: number | null;
};
type CopyRow = { handout_id: string; member_id: string; room_id: string };

const HANDOUTS = `SELECT h.*, (SELECT name FROM members WHERE id = h.made_by) AS made_by_name FROM handouts h`;

function mayManage(actor: Actor, row: HandoutRow): boolean {
  return row.made_by === actor.id || can(actor.role, "room.manage");
}

function managed(ctx: TeamContext, actor: Actor, id: string): HandoutRow {
  const row = ctx.sql.all<HandoutRow>(`${HANDOUTS} WHERE h.id = ?`, id)[0];
  if (!row || !mayManage(actor, row)) throw new TeamError(404, "That handout is not here.");
  return row;
}

function deadline(ctx: TeamContext, value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value)) throw new TeamError(400, "That is not a time.");
  if ((value as number) <= ctx.now()) throw new TeamError(400, "Choose a deadline that is still to come.");
  return value as number;
}

/** Writes down who gets a copy. People who have one keep it. */
function addPeople(ctx: TeamContext, handoutId: string, value: unknown): number {
  if (!Array.isArray(value) || value.length === 0) throw new TeamError(400, "Choose at least one person.");
  const have = new Set(
    ctx.sql
      .all<{ member_id: string }>(`SELECT member_id FROM handout_copies WHERE handout_id = ?`, handoutId)
      .map((row) => row.member_id),
  );
  const fresh = [...new Set(value.map(String))].filter((id) => !have.has(id));
  if (have.size + fresh.length > HANDOUT_PEOPLE_MAX) {
    throw new TeamError(400, `A handout can go to ${HANDOUT_PEOPLE_MAX} people at most.`);
  }
  for (const id of fresh) {
    const member = findMember(ctx, id);
    if (!member) throw new TeamError(404, "One of these people is not in this team any more.");
    if (can(member.role, "room.manage")) {
      throw new TeamError(400, `${member.name} is ${member.role === "owner" ? "an owner" : "an admin"} and can open every copy.`);
    }
  }
  // All or none, so nobody finds out afterwards that half the class got nothing.
  const max = limit(CURRENT_PLAN, "rooms");
  const waiting = ctx.sql.all<{ n: number }>(
    `SELECT COUNT(*) AS n FROM handout_copies WHERE made_at IS NULL`,
  )[0]!.n;
  const left = max === null ? Infinity : max - used(ctx, "rooms") - waiting;
  if (fresh.length > left) {
    throw new TeamError(409, `This needs ${fresh.length} new rooms, and this team has place for ${Math.max(0, left)} more.`);
  }
  requireSpace(ctx, "storage");
  for (const id of fresh) {
    ctx.sql.run(
      `INSERT INTO handout_copies (handout_id, member_id, room_id) VALUES (?, ?, ?)`,
      handoutId,
      id,
      newId("r"),
    );
  }
  return fresh.length;
}

function mustTakeRooms(ctx: TeamContext): void {
  if (ctx.sql.all(`SELECT 1 FROM team_deletion`).length > 0) {
    throw new TeamError(409, "This team is waiting to be deleted, so it takes no new rooms.");
  }
}

async function makeCopy(ctx: TeamContext, copy: CopyRow): Promise<void> {
  const handout = ctx.sql.all<HandoutRow>(`${HANDOUTS} WHERE h.id = ?`, copy.handout_id)[0];
  const student = findMember(ctx, copy.member_id);
  if (!handout || !student) {
    ctx.sql.run(`DELETE FROM handout_copies WHERE room_id = ? AND made_at IS NULL`, copy.room_id);
    return;
  }
  const note = handout.text.replace(/\{\{\s*name\s*\}\}/g, () => student.name);
  await withRoomPlace(ctx, async () => {
    const made = await ctx.rooms.create(copy.room_id, { teamId: ctx.teamId, text: note, linkPolicy: "off" });
    // Made by an earlier try whose answer got lost.
    if (!made.ok && !(await ctx.rooms.readText(copy.room_id, ctx.teamId)).ok) throw new Error(made.error);
  });
  const title = `${handout.title} – ${student.name}`;
  const now = ctx.now();
  const first = ctx.sql.transaction(() => {
    const still = ctx.sql.all(`SELECT 1 FROM handout_copies WHERE room_id = ? AND made_at IS NULL`, copy.room_id);
    if (still.length === 0) return false;
    ctx.sql.run(
      `INSERT INTO rooms (id, title, default_access, link_policy, added_by, added_at) VALUES (?, ?, 'none', 'off', ?, ?)`,
      copy.room_id,
      title,
      handout.made_by,
      now,
    );
    for (const id of [handout.made_by, copy.member_id]) {
      ctx.sql.run(
        `INSERT OR REPLACE INTO room_grants (room_id, member_id, access) VALUES (?, ?, 'edit')`,
        copy.room_id,
        id,
      );
    }
    ctx.sql.run(`UPDATE handout_copies SET made_at = ? WHERE room_id = ?`, now, copy.room_id);
    return true;
  });
  if (!first) {
    // The handout was taken off the list meanwhile, so nothing points to this room.
    const known = ctx.sql.all(`SELECT 1 FROM rooms WHERE id = ?`, copy.room_id).length > 0;
    if (!known) await ctx.rooms.erase(copy.room_id, ctx.teamId);
    return;
  }
  ctx.record(
    { id: handout.made_by, name: handout.made_by_name },
    { action: "room.added", target: copy.room_id, detail: { title, linkPolicy: "off", handout: handout.title } },
  );
}

async function makeCopies(ctx: TeamContext): Promise<void> {
  // A team that is waiting to be deleted takes no new rooms. Undoing that starts the job again.
  if (ctx.sql.all(`SELECT 1 FROM team_deletion`).length > 0) return;
  const rows = ctx.sql.all<CopyRow>(
    `SELECT * FROM handout_copies WHERE made_at IS NULL AND next_try <= ? ORDER BY next_try, rowid LIMIT ?`,
    ctx.now(),
    COPIES_AT_ONCE,
  );
  await Promise.all(
    rows.map((row) =>
      makeCopy(ctx, row).catch(() =>
        ctx.sql.run(
          `UPDATE handout_copies SET next_try = ? WHERE room_id = ?`,
          ctx.now() + RETRY_MS,
          row.room_id,
        ),
      ),
    ),
  );
}

/** Gives or takes the right to edit after a deadline passed or moved. */
async function applyDeadlines(ctx: TeamContext): Promise<void> {
  ctx.sql.transaction(() => {
    const rows = ctx.sql.all<CopyRow & { late: number }>(
      `SELECT * FROM (
         SELECT c.*, COALESCE(c.due_at, h.due_at, ?) <= ? AS late
         FROM handout_copies c JOIN handouts h ON h.id = c.handout_id WHERE c.made_at IS NOT NULL)
       WHERE late != closed`,
      Number.MAX_SAFE_INTEGER,
      ctx.now(),
    );
    for (const { room_id, member_id, late } of rows) {
      // Only if the person is still named there: somebody may have stopped sharing it.
      ctx.sql.run(
        `UPDATE room_grants SET access = ? WHERE room_id = ? AND member_id = ?`,
        late ? "view" : "edit",
        room_id,
        member_id,
      );
      ctx.sql.run(`UPDATE handout_copies SET closed = ? WHERE room_id = ?`, late, room_id);
      noteDrop(ctx, member_id, room_id);
    }
  });
  const next = await sendDrops(ctx);
  if (next !== null) ctx.wakeAt(next);
}

async function work(ctx: TeamContext): Promise<number | null> {
  await makeCopies(ctx);
  await applyDeadlines(ctx);
  const { at } = ctx.sql.all<{ at: number | null }>(
    `SELECT MIN(at) AS at FROM (
       SELECT MIN(next_try) AS at FROM handout_copies
         WHERE made_at IS NULL AND NOT EXISTS (SELECT 1 FROM team_deletion)
       UNION ALL
       SELECT MIN(COALESCE(c.due_at, h.due_at)) FROM handout_copies c JOIN handouts h ON h.id = c.handout_id
         WHERE c.made_at IS NOT NULL AND c.closed = 0)`,
  )[0]!;
  return at === null ? null : Math.max(at, ctx.now() + 100);
}

async function workNow(ctx: TeamContext): Promise<void> {
  const next = await work(ctx);
  if (next !== null) ctx.wakeAt(next);
}

function copiesOf(ctx: TeamContext, handoutId: string): HandoutCopy[] {
  return ctx.sql
    .all<{
      memberId: string;
      name: string;
      roomId: string;
      madeAt: number | null;
      trashed: number;
      openedAt: number | null;
      changedAt: number | null;
      dueAt: number | null;
      closed: number;
    }>(
      `SELECT c.member_id AS memberId, m.name, c.room_id AS roomId, c.made_at AS madeAt, c.due_at AS dueAt, c.closed,
         EXISTS (SELECT 1 FROM trash WHERE room_id = c.room_id) AS trashed,
         (SELECT at FROM room_opens WHERE room_id = c.room_id AND member_id = c.member_id) AS openedAt,
         (SELECT changed_at FROM room_stats WHERE room_id = c.room_id AND changed_at > c.made_at) AS changedAt
       FROM handout_copies c JOIN members m ON m.id = c.member_id
       WHERE c.handout_id = ? ORDER BY m.name COLLATE NOCASE, m.id`,
      handoutId,
    )
    .map(({ madeAt, trashed, closed, ...copy }) => ({
      ...copy,
      state: madeAt === null ? "waiting" : trashed ? "trash" : "ready",
      closed: closed === 1,
    }));
}

const ID = "([a-z0-9]{4,64})";
const ONE = new RegExp(`^handouts/${ID}$`);

const routes: Route[] = [
  {
    method: "GET",
    path: /^handouts$/,
    can: "room.add",
    async run({ ctx }, actor) {
      await measureJustUsed(ctx, 40);
      const handouts = ctx.sql
        .all<HandoutRow>(`${HANDOUTS} ORDER BY h.made_at DESC, h.id`)
        .filter((row) => mayManage(actor, row))
        .map(
          (row): Handout => ({
            id: row.id,
            title: row.title,
            madeByName: row.made_by_name,
            madeAt: row.made_at,
            dueAt: row.due_at,
            copies: copiesOf(ctx, row.id),
          }),
        );
      return { body: { handouts } };
    },
  },
  {
    method: "POST",
    path: /^handouts$/,
    can: "room.add",
    async run({ ctx, body }, actor) {
      mustTakeRooms(ctx);
      const title = text(body.title, "The title", HANDOUT_TITLE_MAX);
      if (typeof body.text !== "string" || body.text.length > LIBRARY_LIMITS.templateText) {
        throw new TeamError(400, `The text can be ${LIBRARY_LIMITS.templateText} characters at most.`);
      }
      const note = body.text;
      const due = deadline(ctx, body.dueAt);
      const id = newId("h");
      const people = ctx.sql.transaction(() => {
        ctx.sql.run(
          `INSERT INTO handouts (id, title, text, made_by, made_at, due_at) VALUES (?, ?, ?, ?, ?, ?)`,
          id,
          title,
          note,
          actor.id,
          ctx.now(),
          due,
        );
        return addPeople(ctx, id, body.memberIds);
      });
      ctx.record(actor, { action: "handout.made", target: id, detail: { title, people, dueAt: due } });
      await workNow(ctx);
      return { status: 201, body: { id } };
    },
  },
  {
    // People who have a copy already are left as they are.
    method: "POST",
    path: new RegExp(`^handouts/${ID}/people$`),
    can: "room.add",
    async run({ ctx, params, body }, actor) {
      mustTakeRooms(ctx);
      const row = managed(ctx, actor, params[0]!);
      const people = ctx.sql.transaction(() => addPeople(ctx, row.id, body.memberIds));
      if (people > 0) {
        ctx.record(actor, { action: "handout.people_added", target: row.id, detail: { title: row.title, people } });
      }
      await workNow(ctx);
      return { body: { added: people } };
    },
  },
  {
    method: "PATCH",
    path: ONE,
    can: "room.add",
    async run({ ctx, params, body }, actor) {
      const row = managed(ctx, actor, params[0]!);
      const due = deadline(ctx, body.dueAt);
      ctx.sql.run(`UPDATE handouts SET due_at = ? WHERE id = ?`, due, row.id);
      ctx.record(actor, { action: "handout.deadline_changed", target: row.id, detail: { title: row.title, dueAt: due } });
      await workNow(ctx);
      return { body: { ok: true } };
    },
  },
  {
    // One person's own deadline. Null goes back to everyone's.
    method: "PATCH",
    path: new RegExp(`^handouts/${ID}/people/${ID}$`),
    can: "room.add",
    async run({ ctx, params, body }, actor) {
      const row = managed(ctx, actor, params[0]!);
      const due = deadline(ctx, body.dueAt);
      const copy = copiesOf(ctx, row.id).find((c) => c.memberId === params[1]);
      if (!copy) throw new TeamError(404, "That person has no copy.");
      ctx.sql.run(
        `UPDATE handout_copies SET due_at = ? WHERE handout_id = ? AND member_id = ?`,
        due,
        row.id,
        copy.memberId,
      );
      ctx.record(actor, {
        action: "handout.deadline_changed",
        target: row.id,
        detail: { title: row.title, name: copy.name, dueAt: due },
      });
      await workNow(ctx);
      return { body: { ok: true } };
    },
  },
  {
    // The copies stay as ordinary rooms of the team, with the access they have now.
    method: "DELETE",
    path: ONE,
    can: "room.add",
    run({ ctx, params }, actor) {
      const row = managed(ctx, actor, params[0]!);
      ctx.sql.transaction(() => {
        ctx.sql.run(`DELETE FROM handout_copies WHERE handout_id = ?`, row.id);
        ctx.sql.run(`DELETE FROM handouts WHERE id = ?`, row.id);
      });
      ctx.record(actor, { action: "handout.removed", target: row.id, detail: { title: row.title } });
      return { body: { ok: true } };
    },
  },
];

export const handouts: TeamFeature = {
  name: "handouts",
  schema: SCHEMA,
  routes,
  job: work,
  onEvent(ctx, { action, target }) {
    // Gone for good, so the person can be given a new one.
    if (action === "room.removed" || action === "room.deleted") {
      ctx.sql.run(`DELETE FROM handout_copies WHERE room_id = ?`, target ?? null);
    }
    if (action === "team.deletion_undone") ctx.wakeAt(ctx.now());
  },
  exportData: (ctx) => ({
    "handouts.json": ctx.sql
      .all<HandoutRow>(`${HANDOUTS} ORDER BY h.made_at, h.id`)
      .map((row) => ({
        title: row.title,
        madeBy: row.made_by_name,
        madeAt: row.made_at,
        dueAt: row.due_at,
        copies: copiesOf(ctx, row.id).map(({ name, roomId, dueAt }) => ({ name, roomId, dueAt })),
      })),
  }),
};
