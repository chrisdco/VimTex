import { TOKEN_SCOPES, type ApiToken } from "../../connect.ts";
import { TOKEN_DAYS } from "../../contract.ts";
import type { TeamAction } from "../../policy.ts";
import { bearer, hashSecret, newId, newSecret, TeamError, text, type Route } from "../http.ts";
import { limitCalls } from "../rate.ts";
import { findMember } from "../members.ts";
import type { TeamContext, TeamFeature } from "../types.ts";
import { hasSsoAccount, readSso } from "./signin.ts";

const PREFIX = "vtx_";
const DAY = 24 * 60 * 60 * 1000;
const MAX_TOKENS = 50;
const CALLS_A_MINUTE = 120;

type TokenRow = {
  id: string;
  name: string;
  scopes: string;
  member_id: string;
  created_at: number;
  expires_at: number;
  last_used_at: number | null;
};

const SCHEMA = [
  [
    `CREATE TABLE api_tokens (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      scopes TEXT NOT NULL, member_id TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, last_used_at INTEGER)`,
  ],
];

const toToken = (ctx: TeamContext, row: TokenRow): ApiToken => ({
  id: row.id,
  name: row.name,
  scopes: JSON.parse(row.scopes) as TeamAction[],
  madeBy: findMember(ctx, row.member_id)?.name ?? "Someone who left",
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  lastUsedAt: row.last_used_at,
});

/** At least one scope, each from the list, without repeats. */
function readScopes(value: unknown): TeamAction[] {
  const asked = Array.isArray(value) ? value : [];
  const scopes = TOKEN_SCOPES.map((s) => s.id).filter((id) => asked.includes(id));
  if (scopes.length === 0 || scopes.length !== asked.length) {
    throw new TeamError(400, "Choose what the token can do.");
  }
  return scopes;
}

const routes: Route[] = [
  {
    method: "GET",
    path: /^tokens$/,
    can: "integration.manage",
    run({ ctx }) {
      const rows = ctx.sql.all<TokenRow>(`SELECT * FROM api_tokens ORDER BY created_at DESC, id`);
      return { body: { tokens: rows.map((row) => toToken(ctx, row)) } };
    },
  },
  {
    method: "POST",
    path: /^tokens$/,
    can: "integration.manage",
    run({ ctx, body }, actor) {
      const name = text(body.name, "The name", 60);
      const scopes = readScopes(body.scopes);
      const days = body.days ?? 90;
      const most = ctx.settings().tokenMaxDays;
      if (!TOKEN_DAYS.some((d) => d === days) || Number(days) > most) {
        throw new TeamError(400, `A token in this team can last ${most} days at most.`);
      }
      const { n } = ctx.sql.all<{ n: number }>(`SELECT COUNT(*) AS n FROM api_tokens`)[0]!;
      if (n >= MAX_TOKENS) throw new TeamError(409, "Too many tokens. Revoke some first.");
      const token = PREFIX + newSecret();
      const id = newId("k");
      const now = ctx.now();
      const expiresAt = now + Number(days) * DAY;
      ctx.sql.run(
        `INSERT INTO api_tokens (id, token_hash, name, scopes, member_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        hashSecret(token),
        name,
        JSON.stringify(scopes),
        actor.id,
        now,
        expiresAt,
      );
      ctx.record(actor, { action: "token.created", target: id, detail: { name, scopes, days } });
      // Shown once. Only its hash is kept.
      return { status: 201, body: { id, token, expiresAt } };
    },
  },
  {
    method: "DELETE",
    path: /^tokens\/(\w+)$/,
    can: "integration.manage",
    run({ ctx, params }, actor) {
      const row = ctx.sql.all<TokenRow>(`SELECT * FROM api_tokens WHERE id = ?`, params[0]!)[0];
      if (!row) throw new TeamError(404, "That token is already gone.");
      ctx.sql.run(`DELETE FROM api_tokens WHERE id = ?`, row.id);
      ctx.record(actor, { action: "token.revoked", target: row.id, detail: { name: row.name } });
      return { body: { ok: true } };
    },
  },
];

export const tokens: TeamFeature = {
  name: "tokens",
  schema: SCHEMA,
  routes,
  /** The service then checks both the scopes and what the maker's role allows today. */
  authenticate(ctx, request) {
    const token = bearer(request);
    if (!token?.startsWith(PREFIX)) return null;
    const now = ctx.now();
    const row = ctx.sql.all<TokenRow>(
      `SELECT * FROM api_tokens WHERE token_hash = ? AND expires_at > ?`,
      hashSecret(token),
      now,
    )[0];
    const maker = row && findMember(ctx, row.member_id);
    if (!row || !maker) throw new TeamError(401, "This token is wrong, revoked or has expired.");
    if (maker.role !== "owner" && readSso(ctx)?.required && !hasSsoAccount(ctx, maker.id)) {
      throw new TeamError(401, "Whoever made this token must first sign in with the team's sign-in service.");
    }
    limitCalls(ctx, row.id, CALLS_A_MINUTE);
    if (now - (row.last_used_at ?? 0) > 60 * 1000) {
      ctx.sql.run(`UPDATE api_tokens SET last_used_at = ? WHERE id = ?`, now, row.id);
    }
    return {
      id: maker.id,
      name: `${maker.name} (token: ${row.name})`,
      role: maker.role,
      sessionId: null,
      scopes: new Set(JSON.parse(row.scopes) as TeamAction[]),
    };
  },
  onEvent(ctx, { action, target }) {
    // Already useless, since authenticate looks for the maker. This clears the list.
    if (action === "member.left" || action === "member.removed") {
      ctx.sql.run(`DELETE FROM api_tokens WHERE member_id = ?`, target);
    }
  },
};
