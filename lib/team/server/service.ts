import {
  DEFAULT_TEAM_SETTINGS,
  TEAM_HEADER,
  TEAM_LIMITS,
  type TeamSettings,
} from "../contract.ts";
import { can, type TeamRole } from "../policy.ts";
import { hashSecret, readCookie, TeamError, text, type Reply, type Route } from "./http.ts";
import { addMember, startSession } from "./members.ts";
import { peopleRoutes } from "./routes/people.ts";
import { roomRoutes } from "./routes/rooms.ts";
import { teamRoutes } from "./routes/team.ts";
import { migrateTeam } from "./schema.ts";
import type { Actor, RoomGateway, Sql, TeamContext, TeamRequest } from "./types.ts";

/** Add a feature by adding its route list here. */
const ROUTES: Route[] = [...teamRoutes, ...peopleRoutes, ...roomRoutes];

const DAY = 24 * 60 * 60 * 1000;
const MAX_BODY = 64 * 1024;

export type TeamHost = {
  teamId: string;
  sql: Sql;
  secret: string;
  rooms: RoomGateway;
  now?: () => number;
  later?: (work: Promise<unknown>) => void;
  wakeAt?: (time: number) => void;
};

export function createContext(host: TeamHost): TeamContext {
  const { sql } = host;
  migrateTeam(sql);
  const now = host.now ?? Date.now;
  return {
    teamId: host.teamId,
    sql,
    secret: host.secret,
    rooms: host.rooms,
    now,
    later: host.later ?? ((work) => void work.catch(() => {})),
    wakeAt: host.wakeAt ?? (() => {}),
    settings() {
      const saved = Object.fromEntries(
        sql
          .all<{ key: string; value: string }>(`SELECT key, value FROM settings`)
          .map((r) => [r.key, JSON.parse(r.value) as unknown]),
      );
      return { ...DEFAULT_TEAM_SETTINGS, ...saved } as TeamSettings;
    },
    record(actor, event) {
      sql.run(
        `INSERT INTO audit (at, actor_id, actor_name, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)`,
        now(),
        actor?.id ?? null,
        actor?.name ?? "VimTex",
        event.action,
        event.target ?? null,
        JSON.stringify(event.detail ?? {}),
      );
      sql.run(`DELETE FROM audit WHERE at < ?`, now() - TEAM_LIMITS.auditDays * DAY);
    },
  };
}

function respond(reply: Reply): Response {
  const headers = new Headers({
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  for (const [name, value] of Object.entries(reply.headers ?? {})) {
    if (value !== undefined) headers.set(name, value);
  }
  return new Response(JSON.stringify(reply.body ?? {}), {
    status: reply.status ?? 200,
    headers,
  });
}

function whoIs(ctx: TeamContext, request: Request): Actor | null {
  const token = readCookie(request);
  if (!token) return null;
  const now = ctx.now();
  const row = ctx.sql.all<{
    session_id: string;
    id: string;
    name: string;
    role: TeamRole;
    last_seen_at: number;
  }>(
    `SELECT s.id AS session_id, m.id, m.name, m.role, s.last_seen_at
     FROM sessions s JOIN members m ON m.id = s.member_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND m.removed_at IS NULL`,
    hashSecret(token),
    now,
  )[0];
  if (!row) return null;
  // Often enough for "last seen", without a write on every request.
  if (now - row.last_seen_at > 5 * 60 * 1000) {
    ctx.sql.run(`UPDATE sessions SET last_seen_at = ? WHERE id = ?`, now, row.session_id);
    ctx.sql.run(`UPDATE members SET last_seen_at = ? WHERE id = ?`, now, row.id);
  }
  return { id: row.id, name: row.name, role: row.role, sessionId: row.session_id };
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (request.method === "GET" || request.method === "DELETE") return {};
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new TeamError(413, "That request is too large.");
  try {
    const value: unknown = raw ? JSON.parse(raw) : {};
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // falls through
  }
  throw new TeamError(400, "The request body must be a JSON object.");
}

function guard(request: Request): void {
  if (request.method !== "GET" && !request.headers.get(TEAM_HEADER)) {
    throw new TeamError(403, `The ${TEAM_HEADER} header is missing.`);
  }
}

async function answer(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof TeamError) return respond({ status: err.status, body: { error: err.message } });
    console.error("[vimtex] team request failed", err);
    return respond({ status: 500, body: { error: "Something went wrong on the server." } });
  }
}

/** `path` is what follows /api/teams/<id>/. */
export function handleTeamRequest(
  ctx: TeamContext,
  request: Request,
  path: string,
): Promise<Response> {
  return answer(async () => {
    guard(request);
    if (ctx.sql.all(`SELECT id FROM team`).length === 0) {
      throw new TeamError(404, "There is no such team.");
    }
    const clean = path.replace(/^\/|\/$/g, "");
    for (const route of ROUTES) {
      const match = route.method === request.method ? clean.match(route.path) : null;
      if (!match) continue;
      let actor: Actor | null = null;
      if (route.can !== "anyone") {
        actor = whoIs(ctx, request);
        if (!actor) throw new TeamError(401, "Sign in to this team first.");
        if (route.can !== "member" && !can(actor.role, route.can, ctx.settings())) {
          throw new TeamError(403, "Your role in this team can't do that.");
        }
      }
      const req: TeamRequest = {
        request,
        url: new URL(request.url),
        params: match.slice(1),
        body: await readBody(request),
        ctx,
      };
      return respond(route.can === "anyone" ? await route.run(req) : await route.run(req, actor!));
    }
    throw new TeamError(404, "Not found.");
  });
}

/** First request of a new team: writes it down and signs its owner in. */
export function createTeam(ctx: TeamContext, request: Request): Promise<Response> {
  return answer(async () => {
    guard(request);
    const body = await readBody(request);
    const name = text(body.name, "The team name", 60);
    const myName = text(body.myName, "Your name", 60);
    if (ctx.sql.all(`SELECT id FROM team`).length > 0) throw new TeamError(409, "Try again.");
    const owner = ctx.sql.transaction(() => {
      ctx.sql.run(`INSERT INTO team (id, name, created_at) VALUES (?, ?, ?)`, ctx.teamId, name, ctx.now());
      return addMember(ctx, myName, "owner");
    });
    ctx.record(owner, { action: "team.created", detail: { name } });
    return respond({
      status: 201,
      body: { id: ctx.teamId, name, me: owner },
      headers: { "set-cookie": startSession(ctx, request, owner.id) },
    });
  });
}
