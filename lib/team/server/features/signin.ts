/** Ways to prove who you are: what you have, and recovery codes for when a device is lost. */
import { randomBytes } from "node:crypto";
import type { MySignIn, SignInOptions } from "../../signin.ts";
import { hashSecret, readCookie, TeamError, type Route } from "../http.ts";
import { dropFromRooms, findMember, startSession } from "../members.ts";
import { countGuess, HELD } from "../proofs.ts";
import type { Actor, TeamContext, TeamFeature } from "../types.ts";

const CODES = 10;
// No i, l, o or u, so a code copied from paper can't be misread.
const LETTERS = "0123456789abcdefghjkmnpqrstvwxyz";

/** 80 random bits as four groups of four. */
function newCode(): string {
  const letters = [...randomBytes(16)].map((byte) => LETTERS[byte % 32]).join("");
  return letters.match(/.{4}/g)!.join("-");
}

const hashCode = (typed: string) =>
  hashSecret(typed.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/o/g, "0").replace(/[il]/g, "1"));

export type SsoRow = {
  name: string;
  issuer: string;
  client_id: string;
  sealed_secret: string;
  join_role: "member" | "guest" | null;
  tested_at: number | null;
  tested_session: string | null;
  required: number;
};

export function readSso(ctx: TeamContext): SsoRow | null {
  return ctx.sql.all<SsoRow>(`SELECT * FROM sso`)[0] ?? null;
}

/** Whoever this browser's session belongs to, also when `held` keeps them out of the team. */
export function browserSession(ctx: TeamContext, request: Request) {
  const token = readCookie(request);
  if (!token) return null;
  const row = ctx.sql.all<{ id: string; member_id: string; held: number }>(
    `SELECT s.id, s.member_id, ${HELD} AS held
     FROM sessions s JOIN members m ON m.id = s.member_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND m.removed_at IS NULL`,
    ctx.now(),
    hashSecret(token),
    ctx.now(),
  )[0];
  const member = row && findMember(ctx, row.member_id);
  return member ? { id: row.id, held: row.held === 1, member } : null;
}

const count = (ctx: TeamContext, table: "passkeys" | "recovery_codes", memberId: string) =>
  ctx.sql.all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE member_id = ?`, memberId)[0]!.n;

/** Ways in that work without the team's sign-in service. */
export function ownWaysIn(ctx: TeamContext, memberId: string): number {
  return count(ctx, "passkeys", memberId) + count(ctx, "recovery_codes", memberId);
}

export function hasSsoAccount(ctx: TeamContext, memberId: string): boolean {
  return (
    ctx.sql.all(
      `SELECT 1 FROM sso_accounts a JOIN sso ON sso.issuer = a.issuer
       WHERE a.member_id = ? AND sso.tested_at IS NOT NULL`,
      memberId,
    ).length > 0
  );
}

/** Signs this browser in and writes it down. */
export function signIn(
  ctx: TeamContext,
  request: Request,
  member: Pick<Actor, "id" | "name">,
  how: "passkey" | "recovery code" | "sso",
): string {
  const cookie = startSession(ctx, request, member.id, how === "sso");
  ctx.record(member, { action: "member.signed_in", target: member.id, detail: { with: how } });
  return cookie;
}

const SCHEMA = [
  [
    `CREATE TABLE one_time (
      hash TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
    `CREATE TABLE wrong_guesses (kind TEXT PRIMARY KEY, since INTEGER NOT NULL, count INTEGER NOT NULL)`,
    `CREATE TABLE recovery_codes (hash TEXT PRIMARY KEY, member_id TEXT NOT NULL)`,
    // Until when the session counts as proven by the team's own sign-in service.
    `ALTER TABLE sessions ADD COLUMN sso_until INTEGER NOT NULL DEFAULT 0`,
  ],
];

const routes: Route[] = [
  {
    method: "GET",
    path: /^sign-in$/,
    can: "anyone",
    run({ ctx, request }) {
      const sso = readSso(ctx);
      const session = browserSession(ctx, request);
      const body: SignInOptions = {
        team: ctx.sql.all<{ name: string }>(`SELECT name FROM team`)[0]!.name,
        sso: sso?.tested_at ? { name: sso.name, required: sso.required === 1 } : null,
        held: session?.held
          ? { name: session.member.name, linked: hasSsoAccount(ctx, session.member.id) }
          : null,
      };
      return { body };
    },
  },
  {
    method: "GET",
    path: /^sign-in\/mine$/,
    can: "member",
    run({ ctx }, actor) {
      const sso = readSso(ctx);
      const passkeys = ctx.sql.all<{ id: string; name: string; created_at: number; last_used_at: number | null }>(
        `SELECT id, name, created_at, last_used_at FROM passkeys WHERE member_id = ? ORDER BY created_at, id`,
        actor.id,
      );
      const body: MySignIn = {
        passkeys: passkeys.map((p) => ({
          id: p.id,
          name: p.name,
          createdAt: p.created_at,
          lastUsedAt: p.last_used_at,
        })),
        codesLeft: count(ctx, "recovery_codes", actor.id),
        sso: sso?.tested_at
          ? { name: sso.name, required: sso.required === 1, linked: hasSsoAccount(ctx, actor.id) }
          : null,
      };
      return { body };
    },
  },
  {
    method: "POST",
    path: /^recovery-codes$/,
    can: "member",
    run({ ctx }, actor) {
      const codes = Array.from({ length: CODES }, newCode);
      ctx.sql.transaction(() => {
        ctx.sql.run(`DELETE FROM recovery_codes WHERE member_id = ?`, actor.id);
        for (const code of codes) {
          ctx.sql.run(`INSERT INTO recovery_codes (hash, member_id) VALUES (?, ?)`, hashCode(code), actor.id);
        }
      });
      ctx.record(actor, { action: "recovery_codes.created", target: actor.id });
      return { status: 201, body: { codes } };
    },
  },
  {
    // Someone who needs a code has lost a device, so every other session ends.
    method: "POST",
    path: /^sign-in\/recovery$/,
    can: "anyone",
    async run({ ctx, request, body }) {
      const hash = hashCode(String(body.code ?? ""));
      const row = ctx.sql.all<{ member_id: string }>(`SELECT member_id FROM recovery_codes WHERE hash = ?`, hash)[0];
      const member = row && findMember(ctx, row.member_id);
      countGuess(ctx, "recovery code", Boolean(member));
      if (!member) throw new TeamError(404, "That code is not right, or it has been used.");
      ctx.sql.transaction(() => {
        ctx.sql.run(`DELETE FROM recovery_codes WHERE hash = ?`, hash);
        ctx.sql.run(`DELETE FROM sessions WHERE member_id = ?`, member.id);
        ctx.sql.run(`DELETE FROM sign_in_links WHERE member_id = ?`, member.id);
      });
      const cookie = signIn(ctx, request, member, "recovery code");
      await dropFromRooms(ctx, member.id);
      return { body: { member }, headers: { "set-cookie": cookie } };
    },
  },
];

export const signin: TeamFeature = {
  name: "signin",
  schema: SCHEMA,
  routes,
  onEvent(ctx, { action, target }) {
    if (action !== "member.left" && action !== "member.removed") return;
    ctx.sql.run(`DELETE FROM passkeys WHERE member_id = ?`, target);
    ctx.sql.run(`DELETE FROM recovery_codes WHERE member_id = ?`, target);
    // Their row in sso_accounts stays: it is how the team knows not to let them back in.
  },
};
