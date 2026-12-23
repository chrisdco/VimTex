/** OpenID Connect, authorization code flow with PKCE. Knows nothing about teams or members. */
import { createHash } from "node:crypto";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet, type JWTPayload } from "jose";
import type { SsoProblemCode } from "../signin.ts";
import { fetchJson, publicAddress } from "./fetch-json.ts";
import type { TeamContext } from "./types.ts";

export class SsoProblem extends Error {
  readonly code: SsoProblemCode;
  constructor(code: SsoProblemCode) {
    super(code);
    this.code = code;
  }
}

/** Signatures made with the provider's private key. Never "none", never a shared secret. */
const ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "EdDSA"];

type Client = { issuer: string; clientId: string };
type Provider = { authorize: URL; token: string; keys: string; basicAuth: boolean };

/** Reads where the provider lives from the one address the admin typed. */
async function discover(ctx: TeamContext, issuer: string): Promise<Provider> {
  const found = await fetchJson(ctx, `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`);
  if (!found) throw new SsoProblem("unreachable");
  const authorize = publicAddress(ctx, found.authorization_endpoint);
  if (found.issuer !== issuer || !authorize) throw new SsoProblem("discovery");
  const methods = found.token_endpoint_auth_methods_supported;
  return {
    authorize,
    token: String(found.token_endpoint),
    keys: String(found.jwks_uri),
    basicAuth: !Array.isArray(methods) || methods.includes("client_secret_basic"),
  };
}

/** The page at the provider where the person signs in. */
export async function authorizeUrl(
  ctx: TeamContext,
  client: Client,
  flow: { state: string; nonce: string; verifier: string; redirectUri: string },
): Promise<string> {
  const { authorize } = await discover(ctx, client.issuer);
  const query = {
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: flow.redirectUri,
    // Name only. We never ask for an email address.
    scope: "openid profile",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
    code_challenge_method: "S256",
  };
  for (const [key, value] of Object.entries(query)) authorize.searchParams.set(key, value);
  return authorize.href;
}

/** Trades the code for an ID token and returns its claims, once every check has passed. */
export async function claimsForCode(
  ctx: TeamContext,
  client: Client & { secret: string },
  flow: { nonce: string; verifier: string; redirectUri: string },
  code: string,
): Promise<JWTPayload & { sub: string }> {
  const provider = await discover(ctx, client.issuer);
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: flow.redirectUri,
    code_verifier: flow.verifier,
  });
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (provider.basicAuth) {
    const pair = `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.secret)}`;
    headers.authorization = `Basic ${Buffer.from(pair).toString("base64")}`;
  } else {
    form.set("client_id", client.clientId);
    form.set("client_secret", client.secret);
  }
  const answer = await fetchJson(ctx, provider.token, { method: "POST", headers, body: form.toString() });
  if (typeof answer?.id_token !== "string") throw new SsoProblem("refused");
  const keys = await fetchJson(ctx, provider.keys);
  if (!Array.isArray(keys?.keys)) throw new SsoProblem("discovery");

  const claims = await jwtVerify(answer.id_token, createLocalJWKSet(keys as unknown as JSONWebKeySet), {
    issuer: client.issuer,
    audience: client.clientId,
    algorithms: ALGORITHMS,
    requiredClaims: ["sub", "exp", "iat"],
    clockTolerance: 60,
    currentDate: new Date(ctx.now()),
  }).then(
    (token) => token.payload,
    () => null,
  );
  const forUs = claims?.azp === undefined || claims.azp === client.clientId;
  if (!claims?.sub || !forUs || claims.nonce !== flow.nonce) throw new SsoProblem("invalid");
  return { ...claims, sub: claims.sub };
}
