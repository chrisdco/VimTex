/**
 * Deleting a whole team: ask by typing its name, wait seven days in which any
 * owner can undo, then remove every room and at last the team's own database.
 */
import { TEAM_DELETE_WAIT_MS, type TeamDeletion } from "../../data.ts";
import { TeamError, type Route } from "../http.ts";
import type { TeamContext, TeamFeature } from "../types.ts";
import { emptyTrash } from "./trash.ts";

type Row = { by_name: string; asked_at: number; due_at: number; started: number };

const SCHEMA = [
  [
    // One row while a deletion waits or runs, none otherwise.
    `CREATE TABLE team_deletion (
      id INTEGER PRIMARY KEY CHECK (id = 1), by_name TEXT NOT NULL,
      asked_at INTEGER NOT NULL, due_at INTEGER NOT NULL, started INTEGER NOT NULL DEFAULT 0)`,
  ],
];

const pending = (ctx: TeamContext) => ctx.sql.all<Row>(`SELECT * FROM team_deletion`)[0];

const toDeletion = (row: Row | undefined): TeamDeletion | null =>
  row ? { byName: row.by_name, askedAt: row.asked_at, dueAt: row.due_at } : null;

/** Locks everyone out and puts every room in line to be erased, in one step. */
function start(ctx: TeamContext): void {
  ctx.sql.transaction(() => {
    ctx.sql.run(`UPDATE team_deletion SET started = 1`);
    ctx.sql.run(`UPDATE members SET removed_at = ? WHERE removed_at IS NULL`, ctx.now());
    for (const table of ["sessions", "sign_in_links", "invites"]) ctx.sql.run(`DELETE FROM ${table}`);
    ctx.sql.run(
      `INSERT INTO trash (room_id, title, room, by_name, trashed_at, gone_at)
       SELECT id, title, '{}', 'VimTex', ?, 0 FROM rooms`,
      ctx.now(),
    );
    ctx.sql.run(`UPDATE trash SET gone_at = 0, next_try = 0`);
    ctx.sql.run(`DELETE FROM rooms`);
  });
}

async function finish(ctx: TeamContext): Promise<number | null> {
  const row = pending(ctx);
  if (!row) return null;
  if (row.due_at > ctx.now()) return row.due_at;
  if (!row.started) start(ctx);
  const next = await emptyTrash(ctx);
  // The database is the list of what is left to erase, so it goes last.
  if (next !== null) return next;
  await ctx.destroy();
  return null;
}

const routes: Route[] = [
  {
    // Everyone in the team may know that it is about to go.
    method: "GET",
    path: /^deletion$/,
    can: "team.read",
    run: ({ ctx }) => ({ body: { deletion: toDeletion(pending(ctx)) } }),
  },
  {
    method: "POST",
    path: /^deletion$/,
    can: "team.delete",
    run({ ctx, body }, actor) {
      if (!actor.sessionId) throw new TeamError(403, "A token can't delete a team. Sign in instead.");
      const { name } = ctx.sql.all<{ name: string }>(`SELECT name FROM team`)[0]!;
      if (String(body.name ?? "").trim() !== name) {
        throw new TeamError(400, "That is not the name of this team.");
      }
      if (pending(ctx)) throw new TeamError(409, "This team is already waiting to be deleted.");
      const due = ctx.now() + TEAM_DELETE_WAIT_MS;
      ctx.sql.run(
        `INSERT INTO team_deletion (id, by_name, asked_at, due_at) VALUES (1, ?, ?, ?)`,
        actor.name,
        ctx.now(),
        due,
      );
      ctx.record(actor, { action: "team.deletion_asked", detail: { dueAt: due } });
      ctx.wakeAt(due);
      return { status: 201, body: { deletion: toDeletion(pending(ctx)) } };
    },
  },
  {
    method: "DELETE",
    path: /^deletion$/,
    can: "team.delete",
    run({ ctx }, actor) {
      const row = pending(ctx);
      if (!row) throw new TeamError(409, "This team is not waiting to be deleted.");
      ctx.sql.run(`DELETE FROM team_deletion`);
      ctx.record(actor, { action: "team.deletion_undone", detail: { askedBy: row.by_name } });
      return { body: { deletion: null } };
    },
  },
];

export const deletion: TeamFeature = { name: "deletion", schema: SCHEMA, routes, job: finish };
