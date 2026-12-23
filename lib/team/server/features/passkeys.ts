/** Passkeys: a key pair on the person's device. The team keeps only the public half. */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { newId, TeamError, text, type Route } from "../http.ts";
import { findMember } from "../members.ts";
import { keepOnce, takeOnce } from "../proofs.ts";
import type { TeamFeature, TeamRequest } from "../types.ts";
import { hasSsoAccount, ownWaysIn, signIn } from "./signin.ts";

const MAX_PASSKEYS = 10;
const NOT_RIGHT = "That passkey did not work here. It may belong to another team, or have been removed.";

type PasskeyRow = {
  id: string;
  member_id: string;
  credential_id: string;
  public_key: string;
  counter: number;
};

/** The site a passkey is tied to: that of the page, which the host has checked. */
function site({ origin }: TeamRequest): { origin: string; rpID: string } {
  if (!origin) throw new TeamError(400, "Passkeys only work from a browser.");
  const rpID = new URL(origin).hostname;
  if (/^[\d.]+$|^\[/.test(rpID)) {
    throw new TeamError(400, "Passkeys need a site name in the address bar, such as localhost, not a number.");
  }
  return { origin, rpID };
}

const bytes = (value: string) => new Uint8Array(Buffer.from(value, "base64url"));

const SCHEMA = [
  [
    `CREATE TABLE passkeys (
      id TEXT PRIMARY KEY, member_id TEXT NOT NULL, name TEXT NOT NULL,
      credential_id TEXT NOT NULL UNIQUE, public_key TEXT NOT NULL, counter INTEGER NOT NULL,
      created_at INTEGER NOT NULL, last_used_at INTEGER)`,
    `CREATE INDEX passkeys_member ON passkeys(member_id)`,
  ],
];

const routes: Route[] = [
  {
    method: "POST",
    path: /^passkeys\/options$/,
    can: "member",
    async run(req, actor) {
      const { ctx } = req;
      const mine = ctx.sql.all<PasskeyRow>(`SELECT * FROM passkeys WHERE member_id = ?`, actor.id);
      if (mine.length >= MAX_PASSKEYS) throw new TeamError(409, "Remove a passkey before you add another.");
      const team = ctx.sql.all<{ name: string }>(`SELECT name FROM team`)[0]!.name;
      const options = await generateRegistrationOptions({
        rpName: "VimTex",
        rpID: site(req).rpID,
        // The browser shows this when someone has passkeys for several teams.
        userName: `${actor.name} (${team})`,
        userDisplayName: actor.name,
        userID: new Uint8Array(Buffer.from(actor.id)),
        challenge: bytes(keepOnce(ctx, "passkey.add", { memberId: actor.id })),
        excludeCredentials: mine.map((p) => ({ id: p.credential_id })),
        // Kept on the device, so nobody types a name; and unlocked by its owner, because
        // the passkey is the whole sign-in.
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      });
      return { body: options };
    },
  },
  {
    method: "POST",
    path: /^passkeys$/,
    can: "member",
    async run(req, actor) {
      const { ctx, body } = req;
      const { origin, rpID } = site(req);
      const name = text(body.name, "The passkey's name", 60);
      const result = await verifyRegistrationResponse({
        response: body.response as RegistrationResponseJSON,
        expectedChallenge: (challenge) =>
          takeOnce<{ memberId: string }>(ctx, "passkey.add", challenge)?.memberId === actor.id,
        expectedOrigin: origin,
        expectedRPID: rpID,
      }).catch(() => null);
      if (!result?.verified) throw new TeamError(400, "The passkey could not be checked. Try again.");
      const { credential } = result.registrationInfo;
      if (ctx.sql.all(`SELECT 1 FROM passkeys WHERE credential_id = ?`, credential.id).length > 0) {
        throw new TeamError(409, "This passkey is already in use.");
      }
      const id = newId("k");
      ctx.sql.run(
        `INSERT INTO passkeys (id, member_id, name, credential_id, public_key, counter, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        actor.id,
        name,
        credential.id,
        Buffer.from(credential.publicKey).toString("base64url"),
        credential.counter,
        ctx.now(),
      );
      ctx.record(actor, { action: "passkey.added", target: actor.id, detail: { name } });
      return { status: 201, body: { id, name } };
    },
  },
  {
    method: "DELETE",
    path: /^passkeys\/(\w+)$/,
    can: "member",
    run({ ctx, params }, actor) {
      const passkey = ctx.sql.all<{ name: string }>(
        `SELECT name FROM passkeys WHERE id = ? AND member_id = ?`,
        params[0]!,
        actor.id,
      )[0];
      if (!passkey) throw new TeamError(404, "That passkey is already gone.");
      const otherWay = ownWaysIn(ctx, actor.id) > 1 || (actor.role !== "owner" && hasSsoAccount(ctx, actor.id));
      if (!otherWay) {
        throw new TeamError(409, "This is your last way in. Add another passkey or make recovery codes first.");
      }
      ctx.sql.run(`DELETE FROM passkeys WHERE id = ?`, params[0]!);
      ctx.record(actor, { action: "passkey.removed", target: actor.id, detail: { name: passkey.name } });
      return { body: { ok: true } };
    },
  },
  {
    method: "POST",
    path: /^sign-in\/passkey\/options$/,
    can: "anyone",
    async run(req) {
      // No list of passkeys: the browser offers its own, and we give nothing away.
      const options = await generateAuthenticationOptions({
        rpID: site(req).rpID,
        challenge: bytes(keepOnce(req.ctx, "passkey.sign-in", {})),
        userVerification: "required",
      });
      return { body: options };
    },
  },
  {
    method: "POST",
    path: /^sign-in\/passkey$/,
    can: "anyone",
    async run(req) {
      const { ctx, request, body } = req;
      const { origin, rpID } = site(req);
      const response = (body.response ?? {}) as AuthenticationResponseJSON;
      const find = () =>
        ctx.sql.all<PasskeyRow>(`SELECT * FROM passkeys WHERE credential_id = ?`, String(response.id ?? ""))[0];
      const passkey = find();
      if (!passkey) throw new TeamError(404, NOT_RIGHT);
      const result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: (challenge) => takeOnce(ctx, "passkey.sign-in", challenge) !== null,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: passkey.credential_id,
          publicKey: bytes(passkey.public_key),
          counter: passkey.counter,
        },
      }).catch(() => null);
      if (!result?.verified) throw new TeamError(400, "The passkey could not be checked. Try again.");
      // Looked up again: it may have been removed while the signature was checked.
      const member = find() && findMember(ctx, passkey.member_id);
      if (!member) throw new TeamError(404, NOT_RIGHT);
      ctx.sql.run(
        `UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?`,
        result.authenticationInfo.newCounter,
        ctx.now(),
        passkey.id,
      );
      return { body: { member }, headers: { "set-cookie": signIn(ctx, request, member, "passkey") } };
    },
  },
];

export const passkeys: TeamFeature = { name: "passkeys", schema: SCHEMA, routes };
