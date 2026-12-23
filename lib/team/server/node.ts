import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { PASS_TTL_MS, TEAM_ID_PATTERN, type LinkPolicy } from "../contract.ts";
import { postFromNode } from "./outbound-node.ts";
import { splitList } from "./fetch-json.ts";
import { nodeWeb } from "./node-web.ts";
import { createContext, createTeam, handleTeamRequest, runTeamJobs } from "./service.ts";
import type { RoomGateway, Sql, SqlValue, TeamContext } from "./types.ts";

type Meta = {
  editSecret: string | null;
  expiresAt: number | null;
  teamId?: string | null;
  linkEpoch?: number;
  passFloor?: Record<string, number>;
};
type Doc = { getText(name: string): { insert(at: number, text: string): void; toString(): string } };
type Socket = { memberId?: string; readOnly: boolean };

const require = createRequire(import.meta.url);
const auth = require("../../../scripts/y-ws/room-auth.js") as {
  getRoomSecret(): string;
  createEditSecret(): string;
  createViewToken(roomId: string, secret?: string, epoch?: number): string;
  verifyEditSecret(presented: string, stored: string | null): boolean;
};
const roomMeta = require("../../../scripts/y-ws/room-meta.js") as {
  getRoomDataDir(): string;
  readRoomMeta(roomId: string): Meta | null;
  upsertRoomMeta(roomId: string, patch: Record<string, unknown>): Meta;
  isRoomExpired(meta: Meta | null): boolean;
};
const sockets = require("../../../scripts/y-ws/utils.js") as {
  closeRoomSockets(roomId: string, match: (socket: Socket) => boolean): void;
  docs: Map<string, Doc>;
  getYDoc(roomId: string): Doc;
  getPersistence(): { provider: { getYDoc(roomId: string): Promise<Doc> } } | null;
};

const closeLinksOver = (roomId: string, policy: LinkPolicy) => {
  if (policy === "edit") return;
  sockets.closeRoomSockets(roomId, (s) => !s.memberId && (policy === "off" || !s.readOnly));
};

const fail = (status: number, error: string) => ({ ok: false as const, status, error });

/** The room, if it is this team's; otherwise why not. */
function owned(roomId: string, teamId: string) {
  const meta = roomMeta.readRoomMeta(roomId);
  if (!meta || roomMeta.isRoomExpired(meta)) {
    return { error: fail(410, "This room has expired or was never opened.") };
  }
  if (meta.teamId !== teamId) return { error: fail(409, "This room does not belong to that team.") };
  return { meta };
}

function newLinks(roomId: string, meta: Meta, patch: Record<string, unknown> = {}) {
  const edit = auth.createEditSecret();
  const linkEpoch = (meta.linkEpoch ?? 0) + 1;
  roomMeta.upsertRoomMeta(roomId, { editSecret: edit, linkEpoch, ...patch });
  return { ok: true as const, edit, view: auth.createViewToken(roomId, undefined, linkEpoch) };
}

const rooms: RoomGateway = {
  async create(roomId, { teamId, text, linkPolicy }) {
    if (roomMeta.readRoomMeta(roomId)) return fail(409, "That room exists already.");
    // Nobody has this secret; "New links" makes one people can use.
    roomMeta.upsertRoomMeta(roomId, { editSecret: auth.createEditSecret(), teamId, linkPolicy });
    sockets.getYDoc(roomId).getText("codemirror").insert(0, text);
    return { ok: true };
  },
  async readText(roomId, teamId) {
    const { error } = owned(roomId, teamId);
    if (error) return error;
    // Also waits for a room that is being opened right now.
    const saved = await sockets.getPersistence()?.provider.getYDoc(roomId);
    const doc = sockets.docs.get(roomId) ?? saved;
    return doc
      ? { ok: true, text: doc.getText("codemirror").toString() }
      : fail(404, "This server has no saved text for that room.");
  },
  async attach(roomId, { teamId, edit, linkPolicy }) {
    const meta = roomMeta.readRoomMeta(roomId);
    if (!meta || roomMeta.isRoomExpired(meta)) {
      return fail(410, "This room has expired or was never opened.");
    }
    if (meta.teamId) return fail(409, "This room already belongs to a team.");
    if (!auth.verifyEditSecret(edit, meta.editSecret)) {
      return fail(403, "You need edit access to the room to add it to a team.");
    }
    roomMeta.upsertRoomMeta(roomId, { teamId, linkPolicy, expiresAt: null });
    closeLinksOver(roomId, linkPolicy);
    return { ok: true };
  },
  async setLinkPolicy(roomId, teamId, linkPolicy) {
    const { error } = owned(roomId, teamId);
    if (error) return error;
    roomMeta.upsertRoomMeta(roomId, { linkPolicy });
    closeLinksOver(roomId, linkPolicy);
    return { ok: true };
  },
  async newLinks(roomId, teamId) {
    const { meta, error } = owned(roomId, teamId);
    if (error) return error;
    const links = newLinks(roomId, meta);
    sockets.closeRoomSockets(roomId, (s) => !s.memberId);
    return links;
  },
  async detach(roomId, teamId) {
    const { meta, error } = owned(roomId, teamId);
    if (error) return error;
    const links = newLinks(roomId, meta, { teamId: null, linkPolicy: "edit", passFloor: {} });
    sockets.closeRoomSockets(roomId, () => true);
    return links;
  },
  async dropMember(roomId, teamId, memberId, at) {
    const { meta } = owned(roomId, teamId);
    // Gone or moved on: there is nothing of this team left to close.
    if (!meta) return true;
    const recent = Object.entries(meta.passFloor ?? {}).filter(([, t]) => t > at - PASS_TTL_MS);
    roomMeta.upsertRoomMeta(roomId, {
      passFloor: { ...Object.fromEntries(recent), [memberId]: at },
    });
    sockets.closeRoomSockets(roomId, (s) => s.memberId === memberId);
    return true;
  },
};

/** A team is one SQLite file next to the room files. */
export function openTeamDb(file: string): Sql {
  // Asked for at run time: only this server needs it, and bundlers don't know it.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as unknown as {
    DatabaseSync: new (file: string) => {
      exec(query: string): void;
      prepare(query: string): {
        run(...params: SqlValue[]): unknown;
        all(...params: SqlValue[]): unknown[];
      };
    };
  };
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  const run = (query: string, ...params: SqlValue[]) => void db.prepare(query).run(...params);
  return {
    all: <T>(query: string, ...params: SqlValue[]) => db.prepare(query).all(...params) as T[],
    run,
    transaction(fn) {
      run("BEGIN IMMEDIATE");
      try {
        const value = fn();
        run("COMMIT");
        return value;
      } catch (err) {
        run("ROLLBACK");
        throw err;
      }
    },
  };
}

// Kept on globalThis so a dev reload does not open the same file twice.
const store = globalThis as typeof globalThis & { __vimtexTeams?: Map<string, TeamContext> };
const contexts = (store.__vimtexTeams ??= new Map());

function contextFor(teamId: string, create: boolean): TeamContext | null {
  const open = contexts.get(teamId);
  if (open) return open;
  const dir = path.join(roomMeta.getRoomDataDir(), "..", "teams");
  const file = path.join(dir, `${teamId}.sqlite`);
  if (!create && !fs.existsSync(file)) return null;
  fs.mkdirSync(dir, { recursive: true });
  let timer: { at: number; id: NodeJS.Timeout } | null = null;
  const ctx = createContext({
    teamId,
    sql: openTeamDb(file),
    secret: auth.getRoomSecret(),
    rooms,
    outbound: { local: process.env.TEAM_WEBHOOKS_ALLOW_LOCAL === "1", post: postFromNode },
    web: nodeWeb(splitList(process.env.TEAM_SSO_HOSTS)),
    wakeAt(time) {
      if (timer && timer.at <= time) return;
      if (timer) clearTimeout(timer.id);
      const wait = Math.min(Math.max(time - Date.now(), 0), 24 * 60 * 60 * 1000);
      const id = setTimeout(() => {
        timer = null;
        void runTeamJobs(ctx);
      }, wait);
      id.unref();
      timer = { at: time, id };
    },
  });
  contexts.set(teamId, ctx);
  if (!create) void runTeamJobs(ctx);
  return ctx;
}

const no = (status: number, error: string) => Response.json({ error }, { status });

export async function teamRequest(request: Request, parts: string[]): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.headers.get("host")) {
    return no(403, "Origin not allowed.");
  }
  if (parts.length === 0) {
    if (request.method !== "POST") return no(404, "Not found.");
    return createTeam(contextFor(`t${randomBytes(10).toString("hex")}`, true)!, request);
  }
  const [teamId, ...rest] = parts;
  const ctx = TEAM_ID_PATTERN.test(teamId!) ? contextFor(teamId!, false) : null;
  if (!ctx) return no(404, "There is no such team.");
  return handleTeamRequest(ctx, request, rest.map(encodeURIComponent).join("/"), origin);
}
