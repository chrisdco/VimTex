import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { PASS_TTL_MS, TEAM_ID_PATTERN, TEAMS_CLOSED, type LinkPolicy } from "../contract.ts";
import type * as Y from "yjs";
import type { Stroke } from "../../sketch.ts";
import { sketchesOf } from "../../sketch-carry.ts";
import { postFromNode } from "./outbound-node.ts";
import { splitList } from "./fetch-json.ts";
import { nodeWeb } from "./node-web.ts";
import { createContext, createTeam, handleTeamRequest, runTeamJobs } from "./service.ts";
import type { RoomGateway, RoomVersion, Sql, SqlValue, TeamContext } from "./types.ts";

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
const yjs = require("yjs") as typeof Y;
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
  readRoomText(roomId: string, also?: (doc: Y.Doc, text: string) => void): Promise<string | null>;
  eraseRoomText(roomId: string): Promise<void>;
  docs: Map<string, { conns: Map<unknown, unknown> }>;
  changedAt: Map<string, number>;
  getYDoc(roomId: string): Doc;
};
const versions = require("../../../scripts/y-ws/room-snapshots.js") as {
  listSnapshots(roomId: string): {
    id: string;
    label: string;
    createdAt: number;
    byteLength: number;
    kind?: string;
    charLength?: number;
    pinned?: boolean;
    createdBy?: { name?: string };
  }[];
  readSnapshotUpdate(roomId: string, id: string): Uint8Array | null;
  deleteAllSnapshots(roomId: string): void;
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

function newLinks(
  roomId: string,
  meta: Meta,
  patch: Record<string, unknown> = {},
  edit = auth.createEditSecret(),
) {
  const linkEpoch = (meta.linkEpoch ?? 0) + 1;
  roomMeta.upsertRoomMeta(roomId, { editSecret: edit, linkEpoch, ...patch });
  return { ok: true as const, edit, view: auth.createViewToken(roomId, undefined, linkEpoch) };
}

/** Without YPERSISTENCE a note lives in memory only, so its newest version may be all that is left. */
async function noteOf(
  roomId: string,
): Promise<{ text: string; sketches: Record<string, Stroke[]> } | null> {
  let sketches: Record<string, Stroke[]> = {};
  const live = await sockets.readRoomText(roomId, (doc, text) => {
    sketches = sketchesOf(doc, text);
  });
  if (live !== null) return { text: live, sketches };
  const newest = versions.listSnapshots(roomId)[0];
  const update = newest && versions.readSnapshotUpdate(roomId, newest.id);
  if (!update) return null;
  const saved = new yjs.Doc();
  try {
    yjs.applyUpdate(saved, update);
    const text = saved.getText("codemirror").toString();
    return { text, sketches: sketchesOf(saved, text) };
  } finally {
    saved.destroy();
  }
}

const rooms: RoomGateway = {
  async create(roomId, { teamId, text, linkPolicy }) {
    if (roomMeta.readRoomMeta(roomId)) return fail(409, "That room exists already.");
    // Nobody has this secret; "New links" makes one people can use.
    roomMeta.upsertRoomMeta(roomId, { editSecret: auth.createEditSecret(), teamId, linkPolicy });
    sockets.getYDoc(roomId).getText("codemirror").insert(0, text);
    return { ok: true };
  },
  async attach(roomId, { teamId, edit, linkPolicy }) {
    const meta = roomMeta.readRoomMeta(roomId);
    if (!meta || roomMeta.isRoomExpired(meta)) {
      return fail(410, "This room has expired or was never opened.");
    }
    // The same team again finishes a move that stopped half way.
    if (meta.teamId && meta.teamId !== teamId) {
      return fail(409, "This room already belongs to a team.");
    }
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
  async detach(roomId, teamId, edit) {
    const { meta, error } = owned(roomId, teamId);
    if (error) return error;
    const links = newLinks(roomId, meta, { teamId: null, linkPolicy: "edit", passFloor: {} }, edit);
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
  async readText(roomId, teamId) {
    const { error } = owned(roomId, teamId);
    if (error) return error;
    const note = await noteOf(roomId);
    return note ? { ok: true, ...note } : fail(404, "The server no longer has this room's text.");
  },
  async about(roomId, teamId) {
    const { meta, error } = owned(roomId, teamId);
    if (error) return error;
    const saved = versions.listSnapshots(roomId);
    const open = (sockets.docs.get(roomId)?.conns.size ?? 0) > 0;
    const text = (await noteOf(roomId))?.text ?? "";
    return {
      ok: true,
      usedAt: open ? Date.now() : (saved[0]?.createdAt ?? null),
      changedAt: sockets.changedAt.get(roomId) ?? saved[0]?.createdAt ?? null,
      bytes: saved.reduce((sum, v) => sum + v.byteLength, Buffer.byteLength(text)),
      expiresAt: meta.expiresAt,
      versions: saved.map(
        (v): RoomVersion => ({
          id: v.id,
          label: v.label,
          createdAt: v.createdAt,
          kind: v.kind ?? null,
          pinned: Boolean(v.pinned),
          characters: v.charLength ?? null,
          by: v.createdBy?.name ?? null,
        }),
      ),
    };
  },
  async shut(roomId, teamId, at, until) {
    const { meta } = owned(roomId, teamId);
    if (!meta) return true;
    roomMeta.upsertRoomMeta(roomId, {
      linkPolicy: "off",
      passFloor: { "*": at },
      ...(meta.expiresAt ? { expiresAt: Math.max(meta.expiresAt, until) } : {}),
    });
    sockets.closeRoomSockets(roomId, () => true);
    return true;
  },
  async reopen(roomId, teamId, linkPolicy) {
    const { error } = owned(roomId, teamId);
    if (error) return error;
    roomMeta.upsertRoomMeta(roomId, { linkPolicy });
    return { ok: true };
  },
  async erase(roomId, teamId) {
    if (roomMeta.readRoomMeta(roomId)?.teamId !== teamId) return true;
    await sockets.eraseRoomText(roomId);
    versions.deleteAllSnapshots(roomId);
    // The id stays used up, so nobody can open a new room behind an old link.
    roomMeta.upsertRoomMeta(roomId, {
      teamId: null, linkPolicy: "off", passFloor: {}, editSecret: null, passwordHash: null, expiresAt: 1,
    });
    return true;
  },
};

/** A team is one SQLite file next to the room files. */
export function openTeamDb(file: string): Sql & { close(): void } {
  // Asked for at run time: only this server needs it, and bundlers don't know it.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as unknown as {
    DatabaseSync: new (file: string) => {
      exec(query: string): void;
      close(): void;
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
    close: () => db.close(),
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
  const sql = openTeamDb(file);
  let timer: { at: number; id: NodeJS.Timeout } | null = null;
  const ctx = createContext({
    teamId,
    sql,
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
    async destroy() {
      if (timer) clearTimeout(timer.id);
      contexts.delete(teamId);
      sql.close();
      for (const end of ["", "-wal", "-shm"]) fs.rmSync(file + end, { force: true });
    },
  });
  contexts.set(teamId, ctx);
  if (!create) void runTeamJobs(ctx);
  return ctx;
}

/**
 * Picks up every team's unfinished jobs when the server starts. Without this a
 * deletion that is due would wait until somebody visits that team.
 */
export function resumeTeams(): void {
  const dir = path.join(roomMeta.getRoomDataDir(), "..", "teams");
  if (!fs.existsSync(dir)) return;
  for (const file of fs.readdirSync(dir)) {
    const teamId = file.replace(/\.sqlite$/, "");
    if (TEAM_ID_PATTERN.test(teamId)) contextFor(teamId, false);
  }
}

/** For /healthz: can this server write its data and use its database? */
export function storageAnswers(): boolean {
  try {
    const dir = roomMeta.getRoomDataDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    const db = openTeamDb(":memory:");
    db.all("SELECT 1");
    db.close();
    return true;
  } catch {
    return false;
  }
}

const no = (status: number, error: string) => Response.json({ error }, { status });

let made: number[] = [];

/** One count for everyone, as on the Worker. */
function mayMakeTeam(): boolean {
  const now = Date.now();
  made = made.filter((at) => at > now - 60 * 1000);
  if (made.length >= (Number(process.env.TEAM_CREATE_PER_MINUTE) || 10)) return false;
  made.push(now);
  return true;
}

export async function teamRequest(request: Request, parts: string[]): Promise<Response> {
  const origin = request.headers.get("origin");
  // "null" is what a sandboxed page sends. It is nobody's address.
  if (origin && (!URL.canParse(origin) || new URL(origin).host !== request.headers.get("host"))) {
    return no(403, "Origin not allowed.");
  }
  if (parts.length === 0) {
    if (request.method !== "POST") return no(404, "Not found.");
    if (process.env.TEAM_CREATE === "off") return no(403, TEAMS_CLOSED);
    if (!mayMakeTeam()) return no(429, "Many teams are being made right now. Try again in a minute.");
    return createTeam(contextFor(`t${randomBytes(10).toString("hex")}`, true)!, request);
  }
  const [teamId, ...rest] = parts;
  const ctx = TEAM_ID_PATTERN.test(teamId!) ? contextFor(teamId!, false) : null;
  if (!ctx) return no(404, "There is no such team.");
  return handleTeamRequest(ctx, request, rest.map(encodeURIComponent).join("/"), origin);
}
