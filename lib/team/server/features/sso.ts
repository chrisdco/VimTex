/** Optional: the team's own sign-in service. Tested by an admin before anyone else sees it. */
import { SSO_SESSION_TTL_MS } from "../../contract.ts";
import { can } from "../../policy.ts";
import { SSO_JOIN_ROLES, SSO_PROBLEMS, ssoCallbackPath, type SsoSettings } from "../../signin.ts";
import { publicAddress } from "../fetch-json.ts";
import { hashSecret, newSecret, readCookie, sessionCookie, TeamError, text, type Reply, type Route } from "../http.ts";
import { addMember, findMember, listMembers } from "../members.ts";
import { authorizeUrl, claimsForCode, SsoProblem } from "../oidc.ts";
import { keepOnce, takeOnce } from "../proofs.ts";
import { seal, unseal } from "../seal.ts";
import type { Actor, TeamContext, TeamFeature } from "../types.ts";
import { browserSession, hasSsoAccount, ownWaysIn, readSso, signIn, type SsoRow } from "./signin.ts";

const FLOW_COOKIE = "vimtex_sso";
const FLOW_TTL_MS = 10 * 60 * 1000;

/** What we remember while someone is away at the sign-in service. */
type Flow = {
  /** Hash of a cookie, so an answer only counts in the browser that asked. */
  browser: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  /** Set when a signed-in person links their account; null for a plain sign-in. */
  sessionId: string | null;
  /** The team page to come back to. */
  back: string;
};

function toSettings(ctx: TeamContext, row: SsoRow, actor: Actor): SsoSettings {
  return {
    name: row.name,
    issuer: row.issuer,
    clientId: row.client_id,
    joinRole: row.join_role,
    testedAt: row.tested_at,
    testedByYou: row.tested_session !== null && row.tested_session === actor.sessionId,
    required: row.required === 1,
    ownersWithoutOwnWay: ownersWithoutOwnWay(ctx),
  };
}

const ownersWithoutOwnWay = (ctx: TeamContext) =>
  listMembers(ctx)
    .filter((m) => m.role === "owner" && ownWaysIn(ctx, m.id) === 0)
    .map((m) => m.name);

function set(ctx: TeamContext, column: "name" | "join_role" | "required", value: string | number | null) {
  ctx.sql.run(`UPDATE sso SET ${column} = ?`, value);
}

type Account = { member_id: string };
const findAccount = (ctx: TeamContext, issuer: string, subject: string) =>
  ctx.sql.all<Account>(`SELECT member_id FROM sso_accounts WHERE issuer = ? AND subject = ?`, issuer, subject)[0];

/** Links the account to the person in this session. Also counts as the test when an admin does it. */
function link(ctx: TeamContext, sso: SsoRow, sessionId: string, subject: string): void {
  const session = ctx.sql.all<Account>(
    `SELECT member_id FROM sessions WHERE id = ? AND expires_at > ?`,
    sessionId,
    ctx.now(),
  )[0];
  const member = session && findMember(ctx, session.member_id);
  if (!member) throw new SsoProblem("expired");
  const holder = findAccount(ctx, sso.issuer, subject);
  if (holder && holder.member_id !== member.id && findMember(ctx, holder.member_id)) {
    throw new SsoProblem("taken");
  }
  const mine = ctx.sql.all<{ subject: string }>(
    `SELECT subject FROM sso_accounts WHERE issuer = ? AND member_id = ?`,
    sso.issuer,
    member.id,
  )[0];
  // Or a closed account could be swapped for a friend's open one.
  if (mine && mine.subject !== subject) throw new SsoProblem("other");
  if (!mine) {
    ctx.sql.run(
      `INSERT OR REPLACE INTO sso_accounts (issuer, subject, member_id) VALUES (?, ?, ?)`,
      sso.issuer,
      subject,
      member.id,
    );
    ctx.record(member, { action: "sso.linked", target: member.id, detail: { service: sso.name } });
  }
  ctx.sql.run(`UPDATE sessions SET sso_until = ? WHERE id = ?`, ctx.now() + SSO_SESSION_TTL_MS, sessionId);
  if (can(member.role, "signin.manage")) {
    if (!sso.tested_at) ctx.record(member, { action: "sso.tested", detail: { service: sso.name } });
    ctx.sql.run(`UPDATE sso SET tested_at = ?, tested_session = ?`, ctx.now(), sessionId);
  }
}

/** Finds the member by issuer and subject only. A matching name proves nothing. */
function memberFor(ctx: TeamContext, sso: SsoRow, subject: string, name: unknown) {
  const account = findAccount(ctx, sso.issuer, subject);
  if (account) {
    const member = findMember(ctx, account.member_id);
    if (!member) throw new SsoProblem("removed");
    return member;
  }
  if (!sso.join_role) throw new SsoProblem("unknown");
  let shown = "New person";
  try {
    shown = text(typeof name === "string" ? name.slice(0, 60) : "", "Name", 60);
  } catch {
    // No usable name: they can set one under Your sign-in.
  }
  const member = ctx.sql.transaction(() => {
    const added = addMember(ctx, shown, sso.join_role!);
    ctx.sql.run(
      `INSERT INTO sso_accounts (issuer, subject, member_id) VALUES (?, ?, ?)`,
      sso.issuer,
      subject,
      added.id,
    );
    return added;
  });
  ctx.record(member, {
    action: "member.joined",
    target: member.id,
    detail: { name: shown, role: member.role, with: "sso" },
  });
  return member;
}

const SCHEMA = [
  [
    `CREATE TABLE sso (
      only_row INTEGER PRIMARY KEY CHECK (only_row = 1), name TEXT NOT NULL, issuer TEXT NOT NULL,
      client_id TEXT NOT NULL, sealed_secret TEXT NOT NULL, join_role TEXT,
      tested_at INTEGER, tested_session TEXT, required INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE sso_accounts (
      issuer TEXT NOT NULL, subject TEXT NOT NULL, member_id TEXT NOT NULL,
      PRIMARY KEY (issuer, subject))`,
  ],
];

const routes: Route[] = [
  {
    method: "GET",
    path: /^sso$/,
    can: "signin.manage",
    run({ ctx }, actor) {
      const row = readSso(ctx);
      return { body: { sso: row && toSettings(ctx, row, actor) } };
    },
  },
  {
    // Where the service lives and who we are to it. Any change here needs a new test.
    method: "POST",
    path: /^sso$/,
    can: "signin.manage",
    run({ ctx, body }, actor) {
      const before = readSso(ctx);
      const name = text(body.name, "The name", 40);
      const issuer = text(body.issuer, "The issuer address", 300);
      const address = publicAddress(ctx, issuer);
      if (!address || address.search) {
        throw new TeamError(400, "The issuer must be a public address that starts with https://.");
      }
      const clientId = text(body.clientId, "The client ID", 300);
      if (!body.clientSecret && !(before && before.issuer === issuer)) {
        // Or the old secret would be sent to a new address.
        throw new TeamError(400, "Enter the client secret for this issuer.");
      }
      const sealed = body.clientSecret
        ? seal(ctx, text(body.clientSecret, "The client secret", 500))
        : before!.sealed_secret;
      ctx.sql.run(
        `INSERT OR REPLACE INTO sso (only_row, name, issuer, client_id, sealed_secret, join_role)
         VALUES (1, ?, ?, ?, ?, ?)`,
        name,
        issuer,
        clientId,
        sealed,
        before?.join_role ?? null,
      );
      ctx.record(actor, { action: "sso.connected", detail: { service: name, issuer } });
      return { body: { sso: toSettings(ctx, readSso(ctx)!, actor) } };
    },
  },
  {
    method: "PATCH",
    path: /^sso$/,
    can: "signin.manage",
    run({ ctx, body }, actor) {
      const row = readSso(ctx);
      if (!row) throw new TeamError(404, "Connect a sign-in service first.");
      if (body.joinRole !== undefined && body.joinRole !== row.join_role) {
        const role = body.joinRole;
        if (role !== null && !SSO_JOIN_ROLES.includes(role as never)) {
          throw new TeamError(400, "New people can join as member or guest, or not at all.");
        }
        set(ctx, "join_role", role as string | null);
        ctx.record(actor, { action: "sso.join_changed", detail: { service: row.name, role } });
      }
      if (typeof body.required === "boolean" && body.required !== (row.required === 1)) {
        if (body.required) {
          if (!row.tested_session || row.tested_session !== actor.sessionId) {
            throw new TeamError(409, "Test the sign-in yourself first, in this browser.");
          }
          const locked = ownersWithoutOwnWay(ctx);
          if (locked.length > 0) {
            throw new TeamError(
              409,
              `Every owner needs a passkey or recovery codes first, in case the service is down. Missing: ${locked.join(", ")}.`,
            );
          }
        }
        set(ctx, "required", body.required ? 1 : 0);
        ctx.record(actor, { action: "sso.required_changed", detail: { service: row.name, required: body.required } });
      }
      return { body: { sso: toSettings(ctx, readSso(ctx)!, actor) } };
    },
  },
  {
    method: "DELETE",
    path: /^sso$/,
    can: "signin.manage",
    run({ ctx }, actor) {
      const row = readSso(ctx);
      if (!row) throw new TeamError(404, "There is no sign-in service to remove.");
      ctx.sql.run(`DELETE FROM sso`);
      ctx.record(actor, { action: "sso.removed", detail: { service: row.name } });
      return { body: { ok: true } };
    },
  },
  {
    method: "DELETE",
    path: /^sso\/account$/,
    can: "member",
    run({ ctx }, actor) {
      const row = readSso(ctx);
      if (!row || !hasSsoAccount(ctx, actor.id)) throw new TeamError(404, "No account is linked.");
      if (row.required) throw new TeamError(409, `This team requires ${row.name}, so your account stays linked.`);
      // Else someone who is removed later could come back in as a new person.
      if (row.join_role) {
        throw new TeamError(409, `Anyone with a ${row.name} account can join this team, so yours stays linked.`);
      }
      if (ownWaysIn(ctx, actor.id) === 0) {
        throw new TeamError(409, "This is your last way in. Add a passkey or make recovery codes first.");
      }
      ctx.sql.run(`DELETE FROM sso_accounts WHERE issuer = ? AND member_id = ?`, row.issuer, actor.id);
      ctx.record(actor, { action: "sso.unlinked", target: actor.id, detail: { service: row.name } });
      return { body: { ok: true } };
    },
  },
  {
    // `link: true` ties the account to whoever is signed in here, and is also how an admin tests.
    method: "POST",
    path: /^sso\/start$/,
    can: "anyone",
    async run({ ctx, request, origin, body }) {
      const sso = readSso(ctx);
      const session = body.link === true ? browserSession(ctx, request) : null;
      if (body.link === true && !session) throw new TeamError(401, "Sign in to this team first.");
      const mayTest = session && !session.held && can(session.member.role, "signin.manage");
      if (!sso || !(sso.tested_at || mayTest)) throw new TeamError(404, "This team has no sign-in service.");
      if (!origin) throw new TeamError(400, "Start this from the team's page.");
      const browser = newSecret();
      const flow: Flow = {
        browser: hashSecret(browser),
        nonce: newSecret(),
        // PKCE wants at least 43 characters.
        verifier: newSecret() + newSecret(),
        redirectUri: origin + ssoCallbackPath(ctx.teamId),
        sessionId: session?.id ?? null,
        back: body.back === "settings" || body.back === "you" ? body.back : "rooms",
      };
      const state = keepOnce(ctx, "sso", flow, FLOW_TTL_MS);
      try {
        const url = await authorizeUrl(ctx, { issuer: sso.issuer, clientId: sso.client_id }, { ...flow, state });
        const cookie = sessionCookie(request, ctx.teamId, browser, FLOW_TTL_MS, FLOW_COOKIE);
        return { body: { url }, headers: { "set-cookie": cookie } };
      } catch (err) {
        if (err instanceof SsoProblem) throw new TeamError(502, SSO_PROBLEMS[err.code]);
        throw err;
      }
    },
  },
  {
    // The sign-in service sends the browser here. Always answers with a page of ours to go to.
    method: "GET",
    path: /^sso\/callback$/,
    can: "anyone",
    async run({ ctx, request, url }) {
      const flow = takeOnce<Flow>(ctx, "sso", url.searchParams.get("state") ?? "");
      const goTo = (query: string, cookie?: string): Reply => ({
        status: 303,
        // Relative, because behind the web app's rewrite our own address is not the page's.
        headers: { location: `/team/${ctx.teamId}/${flow?.back ?? "rooms"}${query}`, "set-cookie": cookie },
      });
      try {
        const sso = readSso(ctx);
        const browser = readCookie(request, FLOW_COOKIE);
        if (!flow || !sso || !browser || hashSecret(browser) !== flow.browser) throw new SsoProblem("expired");
        const error = url.searchParams.get("error");
        if (error) throw new SsoProblem(error === "access_denied" ? "cancelled" : "refused");
        const issuer = url.searchParams.get("iss");
        if (issuer !== null && issuer !== sso.issuer) throw new SsoProblem("invalid");

        const claims = await claimsForCode(
          ctx,
          { issuer: sso.issuer, clientId: sso.client_id, secret: openSecret(ctx, sso) },
          flow,
          url.searchParams.get("code") ?? "",
        );
        // An admin may have changed the service while we waited for it.
        const now = readSso(ctx);
        if (now?.sealed_secret !== sso.sealed_secret || now.client_id !== sso.client_id) {
          throw new SsoProblem("expired");
        }
        if (flow.sessionId) {
          link(ctx, now, flow.sessionId, claims.sub);
          return goTo(flow.back === "settings" ? "?sso=ok" : "");
        }
        const member = memberFor(ctx, now, claims.sub, claims.name ?? claims.preferred_username);
        return goTo("", signIn(ctx, request, member, "sso"));
      } catch (err) {
        if (err instanceof SsoProblem) return goTo(`?sso=${err.code}`);
        if (err instanceof TeamError && err.status === 409) return goTo("?sso=full");
        throw err;
      }
    },
  },
];

function openSecret(ctx: TeamContext, sso: SsoRow): string {
  try {
    return unseal(ctx, sso.sealed_secret);
  } catch {
    // The server's own secret was changed: an admin has to enter this one again.
    throw new SsoProblem("refused");
  }
}

export const sso: TeamFeature = { name: "sso", schema: SCHEMA, routes };
