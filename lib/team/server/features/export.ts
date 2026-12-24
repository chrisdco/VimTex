/**
 * Everything a team has, in pages the browser asks for one by one and puts into
 * a zip itself. The server therefore never holds a second copy of all notes,
 * keeps no half-finished exports, and stays far below the number of calls one
 * request may make, for 10 rooms or for 1000.
 */
import { DEFAULT_TEAM_SETTINGS, type TeamSettings } from "../../contract.ts";
import type { ExportedRoom, ExportPage, ExportStart } from "../../data.ts";
import { TeamError, type Route } from "../http.ts";
import { listMembers } from "../members.ts";
import type { TeamContext, TeamFeature } from "../types.ts";

const ROOMS_PER_PAGE = 10;
/** A page ends early when its notes are large. */
const PAGE_CHARACTERS = 2_000_000;
/** Pages are given out for this long after the export was written in the log. */
const EXPORT_MS = 24 * 60 * 60 * 1000;

type RoomRow = { id: string; title: string; in_trash: number };

async function readRoom(ctx: TeamContext, row: RoomRow): Promise<ExportedRoom> {
  const none = { ok: false as const, status: 503, error: "The room did not answer." };
  const [text, about] = await Promise.all([
    ctx.rooms.readText(row.id, ctx.teamId).catch(() => none),
    ctx.rooms.about(row.id, ctx.teamId).catch(() => none),
  ]);
  return {
    id: row.id,
    title: row.title,
    inTrash: row.in_trash === 1,
    text: text.ok ? text.text : null,
    ...(text.ok && text.sketches ? { sketches: text.sketches } : {}),
    problem: text.ok ? null : text.error,
    versions: about.ok ? about.versions : [],
  };
}

const EVERY_ROOM = `(SELECT id, title, 0 AS in_trash FROM rooms
  UNION ALL SELECT room_id, title, 1 FROM trash WHERE gone_at > ?)`;

const routes: Route[] = [
  {
    method: "POST",
    path: /^export$/,
    can: "team.export",
    run({ ctx }, actor) {
      const body: ExportStart = {
        team: ctx.sql.all<{ name: string }>(`SELECT name FROM team`)[0]!.name,
        rooms: ctx.sql.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${EVERY_ROOM}`, ctx.now())[0]!.n,
        files: ctx.exportData(),
      };
      // Written at the start: from here on the person can read all of it.
      ctx.record(actor, { action: "team.exported", detail: { rooms: body.rooms } });
      return { body };
    },
  },
  {
    method: "GET",
    path: /^export\/rooms$/,
    can: "team.export",
    async run({ ctx, url }, actor) {
      const started = ctx.sql.all(
        `SELECT 1 FROM audit WHERE at > ? AND action = 'team.exported' AND actor_id = ? LIMIT 1`,
        ctx.now() - EXPORT_MS,
        actor.id,
      );
      if (started.length === 0) throw new TeamError(409, "Start the export again.");
      const rows = ctx.sql.all<RoomRow>(
        `SELECT * FROM ${EVERY_ROOM} WHERE id > ? ORDER BY id LIMIT ?`,
        ctx.now(),
        url.searchParams.get("after") ?? "",
        ROOMS_PER_PAGE + 1,
      );
      const rooms: ExportedRoom[] = [];
      let characters = 0;
      for (const row of rows.slice(0, ROOMS_PER_PAGE)) {
        if (characters > PAGE_CHARACTERS) break;
        const room = await readRoom(ctx, row);
        characters += (room.text?.length ?? 0) + JSON.stringify(room.sketches ?? {}).length;
        rooms.push(room);
      }
      const body: ExportPage = { rooms, next: rows.length > rooms.length ? rooms.at(-1)!.id : null };
      return { body };
    },
  },
];

export const exporting: TeamFeature = {
  name: "export",
  routes,
  exportData(ctx) {
    const team = ctx.sql.all<{ id: string; name: string; created_at: number }>(`SELECT * FROM team`)[0]!;
    const settings = ctx.settings();
    // Named one by one, so a setting that holds a secret can never slip in.
    const known = Object.keys(DEFAULT_TEAM_SETTINGS) as (keyof TeamSettings)[];
    return {
      "team.json": {
        id: team.id,
        name: team.name,
        createdAt: new Date(team.created_at).toISOString(),
        settings: Object.fromEntries(known.map((key) => [key, settings[key]])),
      },
      "people.json": listMembers(ctx).map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        joinedAt: new Date(m.joinedAt).toISOString(),
      })),
    };
  },
};
