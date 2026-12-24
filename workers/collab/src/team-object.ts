import { DurableObject } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { TEAM_API, TEAM_ID_PATTERN, TEAMS_CLOSED } from "../../../lib/team/contract";
import {
  createContext,
  createTeam,
  handleTeamRequest,
  runTeamJobs,
} from "../../../lib/team/server/service";
import { postWithFetch } from "../../../lib/team/server/outbound";
import { splitList } from "../../../lib/team/server/fetch-json";
import type { RoomGateway, RoomResult, Sql, TeamContext } from "../../../lib/team/server/types";
import { requireRoomSecret } from "./auth";
import { json, originAllowed } from "./cors";

/** One object per team: its own database, so no query can cross into another. */
export class TeamObject extends DurableObject<Env> {
  private context: TeamContext | null = null;
  private waking: Promise<void> = Promise.resolve();

  private open(teamId: string): TeamContext {
    return (this.context ??= createContext({
      teamId,
      sql: durableSql(this.ctx.storage),
      secret: requireRoomSecret(this.env),
      rooms: roomGateway(this.env),
      // Fetch on a Worker can't reach a private network, so the name needs no look-up.
      web: {
        trusted: splitList(this.env.TEAM_SSO_HOSTS),
        fetch: (url, init) => fetch(url, init),
      },
      later: (work) => this.ctx.waitUntil(work.catch(() => {})),
      wakeAt: (time) => {
        // One after another, or two calls could both see no alarm and the later one win.
        this.waking = this.waking.then(() => this.wakeNoLaterThan(time)).catch(() => {});
        this.ctx.waitUntil(this.waking);
      },
      // Fetch on a Worker can't reach a private network, and can't look a name up first.
      outbound: { local: this.env.TEAM_WEBHOOKS_ALLOW_LOCAL === "1", post: postWithFetch },
      destroy: async () => {
        this.context = null;
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
      },
    }));
  }

  private async wakeNoLaterThan(time: number): Promise<void> {
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > time) await this.ctx.storage.setAlarm(time);
  }

  private exists(): boolean {
    const { sql } = this.ctx.storage;
    return (
      sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'team'`).toArray().length > 0 &&
      sql.exec(`SELECT 1 FROM team`).toArray().length > 0
    );
  }

  async alarm(): Promise<void> {
    if (!this.exists()) return;
    const row = this.ctx.storage.sql.exec(`SELECT id FROM team`).one();
    await runTeamJobs(this.open(String(row.id)));
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") {
      this.ctx.storage.sql.exec(`SELECT 1`).toArray();
      return new Response("ok");
    }
    const teamId = request.headers.get("x-vimtex-team-id") ?? "";
    // Asking for a made-up team must not leave a database behind.
    if (url.pathname !== TEAM_API && !this.context && !this.exists()) {
      return Response.json({ error: "There is no such team." }, { status: 404 });
    }
    const context = this.open(teamId);
    const path = url.pathname.slice(`${TEAM_API}/${teamId}`.length);
    return url.pathname === TEAM_API
      ? createTeam(context, request)
      : handleTeamRequest(context, request, path, allowedOrigin(request, this.env));
  }
}

/** Behind the web app's rewrite our own address is not the page's, so the page's is read here. */
function allowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("Origin");
  return originAllowed(origin, env) ? origin : null;
}

export async function routeTeam(request: Request, env: Env, url: URL): Promise<Response> {
  if (!originAllowed(request.headers.get("Origin"), env)) {
    return json(env, request, { error: "Origin not allowed." }, 403);
  }
  const creating = url.pathname === TEAM_API && request.method === "POST";
  if (creating) {
    if (env.TEAM_CREATE === "off") return json(env, request, { error: TEAMS_CLOSED }, 403);
    // One count for everyone: behind the web app's rewrite a visitor's address can't be trusted.
    const { success } = (await env.TEAM_RATE_LIMITER?.limit({ key: "create" })) ?? { success: true };
    if (!success) {
      return json(env, request, { error: "Many teams are being made right now. Try again in a minute." }, 429);
    }
  }
  const teamId = creating
    ? `t${randomBytes(10).toString("hex")}`
    : (url.pathname.split("/")[3] ?? "");
  if (!TEAM_ID_PATTERN.test(teamId)) return json(env, request, { error: "Not found." }, 404);
  const headers = new Headers(request.headers);
  headers.set("x-vimtex-team-id", teamId);
  // The team object logs the request itself, with an id the answer carries too.
  return env.TEAM.get(env.TEAM.idFromName(teamId)).fetch(new Request(request, { headers }));
}

let lastCheck = { at: 0, ok: false };

/** Whether a team database answers. Asked at most every ten seconds, as anyone may call it. */
export async function storageAnswers(env: Env): Promise<boolean> {
  if (Date.now() - lastCheck.at > 10_000) {
    const ok = await env.TEAM.get(env.TEAM.idFromName("healthz"))
      .fetch("https://team/healthz")
      .then((res) => res.ok, () => false);
    lastCheck = { at: Date.now(), ok };
  }
  return lastCheck.ok;
}

function durableSql(storage: DurableObjectStorage): Sql {
  return {
    all: <T>(query: string, ...params: Parameters<Sql["run"]>[1][]) =>
      storage.sql.exec(query, ...params).toArray() as T[],
    run: (query, ...params) => void storage.sql.exec(query, ...params),
    transaction: (fn) => storage.transactionSync(fn),
  };
}

function roomGateway(env: Env): RoomGateway {
  const send = async <T extends { ok: true }>(
    roomId: string,
    body: object,
  ): Promise<T | Exclude<RoomResult, { ok: true }>> => {
    const res = await env.ROOM.get(env.ROOM.idFromName(roomId)).fetch(
      new Request(`https://room/api/rooms/${roomId}/internal/team`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-vimtex-internal": env.AI_ADMISSION_SECRET?.trim() || requireRoomSecret(env),
        },
        body: JSON.stringify(body),
      }),
    );
    const value = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    return res.ok && value
      ? value
      : { ok: false, status: res.status, error: value?.error ?? "The room did not answer." };
  };
  return {
    create: (roomId, opts) => send(roomId, { op: "create", ...opts }),
    attach: (roomId, opts) => send(roomId, { op: "attach", ...opts }),
    setLinkPolicy: (roomId, teamId, linkPolicy) => send(roomId, { op: "policy", teamId, linkPolicy }),
    newLinks: (roomId, teamId) => send(roomId, { op: "links", teamId }),
    detach: (roomId, teamId, edit) => send(roomId, { op: "detach", teamId, edit }),
    dropMember: async (roomId, teamId, memberId, at) => {
      const result = await send(roomId, { op: "drop", teamId, memberId, at });
      // Gone or moved on: there is nothing of this team left to close.
      return result.ok || result.status === 409 || result.status === 410;
    },
    readText: (roomId, teamId) => send(roomId, { op: "text", teamId }),
    about: (roomId, teamId) => send(roomId, { op: "about", teamId }),
    shut: async (roomId, teamId, at, until) => {
      const result = await send(roomId, { op: "shut", teamId, at, until });
      return result.ok || result.status === 409 || result.status === 410;
    },
    reopen: (roomId, teamId, linkPolicy) => send(roomId, { op: "reopen", teamId, linkPolicy }),
    erase: async (roomId, teamId) => {
      return (await send(roomId, { op: "erase", teamId })).ok;
    },
  };
}
