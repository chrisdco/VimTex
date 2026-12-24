import {
  TOKEN_DAYS,
  type AuditEntry,
  type LinkPolicy,
  type TeamInfo,
  type TeamSettings,
} from "../../contract.ts";
import { isRoomAccess } from "../../policy.ts";
import { TeamError, text, type Route } from "../http.ts";
import { findMember } from "../members.ts";
import type { TeamContext, TeamFeature } from "../types.ts";

const isPolicy = (v: unknown): v is LinkPolicy => v === "off" || v === "view" || v === "edit";
const isFlag = (v: unknown): v is boolean => typeof v === "boolean";

/** Checks one value per setting; anything not listed here is refused. */
const SETTINGS: { [K in keyof TeamSettings]: (value: unknown) => boolean } = {
  membersCanInvite: isFlag,
  membersCanAddRooms: isFlag,
  defaultLinkPolicy: isPolicy,
  maxLinkPolicy: isPolicy,
  defaultRoomAccess: isRoomAccess,
  tokenMaxDays: (v) => TOKEN_DAYS.includes(v as (typeof TOKEN_DAYS)[number]),
  mcp: isFlag,
};

const SCHEMA = [
  [
    `CREATE TABLE team (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor_id TEXT,
      actor_name TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT NOT NULL)`,
    `CREATE INDEX audit_at ON audit(at)`,
  ],
];

/** Newest first. `action` matches the start of a name, so "room." finds all of them. */
export function readAudit(
  ctx: TeamContext,
  find: {
    limit: number;
    before?: number;
    action?: string;
    who?: string;
    since?: number;
    until?: number;
  },
): AuditEntry[] {
  const { limit, before = Number.MAX_SAFE_INTEGER, action = "", who = "" } = find;
  const { since = 0, until = Number.MAX_SAFE_INTEGER } = find;
  return ctx.sql
    .all<{
      id: number;
      at: number;
      actor_id: string | null;
      actor_name: string;
      action: string;
      target: string | null;
      detail: string;
    }>(
      `SELECT * FROM audit WHERE id < ? AND at >= ? AND at <= ?
         AND (? = '' OR substr(action, 1, length(?)) = ?)
         AND (? = '' OR actor_id = ? OR target = ?)
       ORDER BY id DESC LIMIT ?`,
      before,
      since,
      until,
      action,
      action,
      action,
      who,
      who,
      who,
      limit,
    )
    .map((r) => ({
      id: r.id,
      at: r.at,
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      target: r.target,
      detail: JSON.parse(r.detail) as Record<string, unknown>,
    }));
}

const routes: Route[] = [
  {
    method: "GET",
    path: /^$/,
    can: "team.read",
    run({ ctx }, actor) {
      const team = ctx.sql.all<{ id: string; name: string; created_at: number }>(`SELECT * FROM team`)[0]!;
      const body: TeamInfo = {
        id: team.id,
        name: team.name,
        createdAt: team.created_at,
        settings: ctx.settings(),
        me: findMember(ctx, actor.id)!,
      };
      return { body };
    },
  },
  {
    method: "PATCH",
    path: /^$/,
    can: "team.update",
    run({ ctx, body }, actor) {
      if (body.name !== undefined) {
        const name = text(body.name, "The team name", 60);
        ctx.sql.run(`UPDATE team SET name = ?`, name);
        ctx.record(actor, { action: "team.renamed", detail: { to: name } });
      }
      const patch = (body.settings ?? {}) as Record<string, unknown>;
      const before = ctx.settings() as Record<string, unknown>;
      for (const [key, value] of Object.entries(patch)) {
        const check = Object.hasOwn(SETTINGS, key) ? SETTINGS[key as keyof TeamSettings] : null;
        if (!check?.(value)) throw new TeamError(400, `Unknown setting or value: ${key.slice(0, 40)}.`);
      }
      for (const [key, value] of Object.entries(patch)) {
        if (before[key] === value) continue;
        ctx.sql.run(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`, key, JSON.stringify(value));
        ctx.record(actor, { action: "team.setting_changed", detail: { setting: key, from: before[key], to: value } });
      }
      return { body: { settings: ctx.settings() } };
    },
  },
  {
    method: "GET",
    path: /^audit$/,
    can: "audit.read",
    tokens: true,
    run({ ctx, url }) {
      const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
      const action = url.searchParams.get("action") ?? "";
      const who = url.searchParams.get("member") ?? "";
      const since = Number(url.searchParams.get("since")) || 0;
      const until = Number(url.searchParams.get("until")) || Number.MAX_SAFE_INTEGER;
      const entries = readAudit(ctx, { before, limit, action, who, since, until });
      return { body: { entries, next: entries.length === limit ? entries.at(-1)!.id : null } };
    },
  },
];

export const team: TeamFeature = { name: "team", schema: SCHEMA, routes };
