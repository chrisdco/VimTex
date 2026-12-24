import {
  DEFAULT_TEAM_SETTINGS,
  TEAM_HEADER,
  type TeamSettings,
} from "../contract.ts";
import { can, type TeamRole } from "../policy.ts";
import { CURRENT_PLAN, limit } from "../plans.ts";
import { countFirstToday } from "./daily.ts";
import { bearer, hashSecret, readCookie, TeamError, text, type Reply, type Route } from "./http.ts";
import { logRequest, newRequestId } from "./log.ts";
import { addMember, mustNotHaveEnded, startSession } from "./members.ts";
import { FEATURES } from "./features/index.ts";
import { HELD } from "./proofs.ts";
import { migrateTeam } from "./schema.ts";
import { postWithFetch } from "./outbound.ts";
import type { Actor, Outbound, RoomGateway, Sql, TeamContext, TeamRequest, Web } from "./types.ts";

const ROUTES: Route[] = FEATURES.flatMap((feature) => feature.routes ?? []);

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
  outbound?: Outbound;
  web?: Web;
  destroy?: () => Promise<void>;
};
/** Teams whose database is gone, so a job that is still running stops. */
const destroyed = new WeakSet<TeamContext>();

export function createContext(host: TeamHost): TeamContext {
  const { sql } = host;
  migrateTeam(sql, FEATURES);
  const now = host.now ?? Date.now;
  const ctx: TeamContext = {
    teamId: host.teamId,
    sql,
    secret: host.secret,
    rooms: host.rooms,
    web: host.web ?? { trusted: [], fetch: (url, init) => fetch(url, init) },
    now,
    later: host.later ?? ((work) => void work.catch(() => {})),
    outbound: host.outbound ?? { local: false, post: postWithFetch },
    wakeAt(time) {
      if (!destroyed.has(ctx)) host.wakeAt?.(time);
    },
    exportData: () => Object.assign({}, ...FEATURES.map((f) => f.exportData?.(ctx) ?? {})),
    async destroy() {
      destroyed.add(ctx);
      await host.destroy?.();
    },
    settings() {
      const saved = Object.fromEntries(
        sql
          .all<{ key: string; value: string }>(`SELECT key, value FROM settings`)
          .map((r) => [r.key, JSON.parse(r.value) as unknown]),
      );
      return { ...DEFAULT_TEAM_SETTINGS, ...saved } as TeamSettings;
    },
    record(actor, event) {
      const entry = {
        at: now(),
        actorId: actor?.id ?? null,
        actorName: actor?.name ?? "VimTex",
        action: event.action,
        target: event.target ?? null,
        detail: event.detail ?? {},
      };
      const { id } = sql.all<{ id: number }>(
        `INSERT INTO audit (at, actor_id, actor_name, action, target, detail)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
        entry.at,
        entry.actorId,
        entry.actorName,
        entry.action,
        entry.target,
        JSON.stringify(entry.detail),
      )[0]!;
      for (const feature of FEATURES) feature.onEvent?.(ctx, { id, ...entry });
      const days = limit(CURRENT_PLAN, "logDays");
      if (days !== null) sql.run(`DELETE FROM audit WHERE at < ?`, now() - days * DAY);
    },
  };
  return ctx;
}

/** Runs every feature's job and asks to be woken for the earliest next one. */
export async function runTeamJobs(ctx: TeamContext): Promise<void> {
  const next: number[] = [];
  for (const { name, job } of FEATURES) {
    if (!job) continue;
    try {
      const at = await job(ctx);
      if (destroyed.has(ctx)) return;
      if (at !== null) next.push(at);
    } catch (err) {
      if (destroyed.has(ctx)) return;
      console.error(`[vimtex] team job failed: ${name}`, err);
      next.push(ctx.now() + 5 * 60 * 1000);
    }
  }
  if (next.length > 0) ctx.wakeAt(Math.min(...next));
}

function respond(reply: Reply): Response {
  const headers = new Headers({
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  for (const [name, value] of Object.entries(reply.headers ?? {})) {
    if (value !== undefined) headers.set(name, value);
  }
  return new Response(reply.body === null ? null : JSON.stringify(reply.body ?? {}), {
    status: reply.status ?? 200,
    headers,
  });
}

function whoIs(ctx: TeamContext, request: Request): Actor | null {
  // A request that shows a token is judged by the token alone, never by a cookie beside it.
  const token = bearer(request) ? null : readCookie(request);
  if (!token) {
    for (const feature of FEATURES) {
      const actor = feature.authenticate?.(ctx, request);
      if (actor) return actor;
    }
    return null;
  }
  const now = ctx.now();
  const row = ctx.sql.all<{
    session_id: string;
    id: string;
    name: string;
    role: TeamRole;
    last_seen_at: number;
    held: number;
    person_seen_at: number | null;
  }>(
    `SELECT s.id AS session_id, m.id, m.name, m.role, s.last_seen_at, m.last_seen_at AS person_seen_at,
       ${HELD} AS held
     FROM sessions s JOIN members m ON m.id = s.member_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND m.removed_at IS NULL`,
    now,
    hashSecret(token),
    now,
  )[0];
  if (!row) return null;
  if (row.held) throw new TeamError(401, "Finish signing in with your team's own sign-in.");
  // Often enough for "last seen", without a write on every request.
  if (now - row.last_seen_at > 5 * 60 * 1000) {
    countFirstToday(ctx, "people_active", row.person_seen_at);
    ctx.sql.run(`UPDATE sessions SET last_seen_at = ? WHERE id = ?`, now, row.session_id);
    ctx.sql.run(`UPDATE members SET last_seen_at = ? WHERE id = ?`, now, row.id);
  }
  return { id: row.id, name: row.name, role: row.role, sessionId: row.session_id };
}

/** Counted while it arrives, so a stranger can't fill the server's memory. */
async function readText(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let raw = "";
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    // A character is three bytes at most.
    if (size > MAX_BODY * 3) {
      await reader.cancel();
      throw new TeamError(413, "That request is too large.");
    }
    raw += decoder.decode(value, { stream: true });
  }
  raw += decoder.decode();
  if (raw.length > MAX_BODY) throw new TeamError(413, "That request is too large.");
  return raw;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (request.method === "GET" || request.method === "DELETE") return {};
  const raw = await readText(request);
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
  // A bearer token is never sent by a browser on its own, so it needs no header.
  if (bearer(request)) return;
  if (request.method !== "GET" && !request.headers.get(TEAM_HEADER)) {
    throw new TeamError(403, `The ${TEAM_HEADER} header is missing.`);
  }
}

/** Answers, logs one line, and gives errors an id that can be quoted and looked up. */
async function answer(
  request: Request,
  run: (setRoute: (name: string) => void) => Promise<Response>,
): Promise<Response> {
  const requestId = newRequestId();
  const start = Date.now();
  let route = "unmatched";
  let crash: unknown;
  let response: Response;
  try {
    response = await run((name) => (route = name));
  } catch (err) {
    if (!(err instanceof TeamError)) crash = err;
    const status = err instanceof TeamError ? err.status : 500;
    const error = err instanceof TeamError ? err.message : "Something went wrong on the server.";
    const headers = err instanceof TeamError ? err.headers : undefined;
    response = respond({ status, body: { error, requestId }, headers });
  }
  response.headers.set("x-request-id", requestId);
  logRequest({ method: request.method, route, status: response.status, ms: Date.now() - start, requestId }, crash);
  return response;
}

/** `path` is what follows /api/teams/<id>/. `origin` must be one the host allows, or null. */
export function handleTeamRequest(
  ctx: TeamContext,
  request: Request,
  path: string,
  origin: string | null = null,
): Promise<Response> {
  return answer(request, async (setRoute) => {
    guard(request);
    if (ctx.sql.all(`SELECT id FROM team`).length === 0) {
      throw new TeamError(404, "There is no such team.");
    }
    const clean = path.replace(/^\/|\/$/g, "");
    for (const route of ROUTES) {
      const match = route.method === request.method ? clean.match(route.path) : null;
      if (!match) continue;
      const ids = new Set(match.slice(1));
      setRoute(clean.split("/").map((part) => (ids.has(part) ? ":id" : part)).join("/") || "team");
      let actor: Actor | null = null;
      if (route.can !== "anyone") {
        actor = whoIs(ctx, request);
        if (!actor) throw new TeamError(401, "Sign in to this team first.");
        mustNotHaveEnded(ctx, actor.id);
        if (actor.scopes && !(route.tokens && (route.can === "member" || actor.scopes.has(route.can)))) {
          throw new TeamError(403, "This token is not allowed to do that.");
        }
        if (route.can !== "member" && !can(actor.role, route.can, ctx.settings())) {
          throw new TeamError(403, "Your role in this team can't do that.");
        }
      }
      const req: TeamRequest = {
        request,
        origin,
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
export async function createTeam(ctx: TeamContext, request: Request): Promise<Response> {
  const reply = await answer(request, async (setRoute) => {
    setRoute("create");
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
  // A request that made no team leaves no database behind.
  if (ctx.sql.all(`SELECT id FROM team`).length === 0) await ctx.destroy();
  return reply;
}
