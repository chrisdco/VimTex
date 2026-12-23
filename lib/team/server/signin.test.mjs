/** Passkeys, recovery codes, sessions and the team's own sign-in, mostly the refusals. */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { generateKeyPair } from "jose";
import { CLIENT, startFakeOidc } from "../../../scripts/fake-oidc.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-signin-"));
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
const oidc = await startFakeOidc();
process.env.TEAM_SSO_HOSTS = new URL(oidc.issuer).host;
const { teamRequest, openTeamDb } = await import("./node.ts");
const { publicAddress, fetchJson } = await import("./fetch-json.ts");
const { isPublicIp } = await import("./node-web.ts");
test.after(async () => {
  await oidc.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});
test.beforeEach(() => {
  oidc.user = { sub: "u-1", name: "Ada Lund" };
  oidc.tamper = (claims) => claims;
  oidc.signingKey = null;
});

const ORIGIN = "https://app.test";

/** One browser: keeps every cookie it is given. */
function browser() {
  const jar = new Map();
  return async function call(method, url, body, origin = ORIGIN) {
    const [pathname, query = ""] = url.split("?");
    const headers = { "x-vimtex-team": "1", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
    if (method !== "GET") Object.assign(headers, { origin, host: new URL(origin).host });
    const res = await teamRequest(
      new Request(`${ORIGIN}/api/teams${pathname}?${query}`, {
        method,
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      pathname.split("/").filter(Boolean),
    );
    const set = res.headers.get("set-cookie")?.split(";")[0].split("=");
    if (set) jar.set(set[0], set[1]);
    return { status: res.status, location: res.headers.get("location"), ...(await res.json()) };
  };
}

async function newTeam() {
  const call = browser();
  const team = await call("POST", "", { name: "Lab", myName: "Ada" });
  const on = (use) => (method, url, body, origin) => use(method, `/${team.id}${url}`, body, origin);
  const ada = on(call);
  const join = async (role, name) => {
    const { token } = await ada("POST", "/invites", { role });
    const one = on(browser());
    return Object.assign(one, { id: (await one("POST", "/join", { token, name })).member.id });
  };
  return { id: team.id, ada, me: team.me, join, visitor: () => on(browser()) };
}

/** A software security key: makes and uses one passkey, the way a browser would report it. */
function device({ origin = ORIGIN, verified = true } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const id = randomBytes(16);
  const jwk = publicKey.export({ format: "jwk" });
  const cborBytes = (b) => Buffer.concat([b.length < 24 ? Buffer.from([0x40 + b.length]) : b.length < 256 ? Buffer.from([0x58, b.length]) : Buffer.from([0x59, b.length >> 8, b.length & 255]), b]);
  const cborText = (s) => Buffer.concat([Buffer.from([0x60 + s.length]), Buffer.from(s)]);
  const flags = verified ? 0x05 : 0x01;
  const rpHash = createHash("sha256").update(new URL(origin).hostname).digest();
  const client = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const answer = (response) => ({
    id: id.toString("base64url"),
    rawId: id.toString("base64url"),
    type: "public-key",
    clientExtensionResults: {},
    response,
  });
  return {
    register({ challenge }) {
      const cose = Buffer.concat([
        Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]),
        cborBytes(Buffer.from(jwk.x, "base64url")),
        Buffer.from([0x22]),
        cborBytes(Buffer.from(jwk.y, "base64url")),
      ]);
      const authData = Buffer.concat([rpHash, Buffer.from([0x40 | flags, 0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]);
      const attestation = Buffer.concat([
        Buffer.from([0xa3]),
        cborText("fmt"), cborText("none"),
        cborText("attStmt"), Buffer.from([0xa0]),
        cborText("authData"), cborBytes(authData),
      ]);
      return answer({
        clientDataJSON: client("webauthn.create", challenge).toString("base64url"),
        attestationObject: attestation.toString("base64url"),
      });
    },
    use({ challenge }) {
      const authData = Buffer.concat([rpHash, Buffer.from([flags, 0, 0, 0, 0])]);
      const data = client("webauthn.get", challenge);
      const signed = Buffer.concat([authData, createHash("sha256").update(data).digest()]);
      return answer({
        clientDataJSON: data.toString("base64url"),
        authenticatorData: authData.toString("base64url"),
        signature: sign("sha256", signed, privateKey).toString("base64url"),
      });
    },
  };
}

async function addPasskey(call, key = device(), name = "Laptop") {
  const options = await call("POST", "/passkeys/options");
  return call("POST", "/passkeys", { name, response: key.register(options) });
}

test("a passkey signs its owner in on a new browser, and each challenge works once", async () => {
  const { ada, me, visitor } = await newTeam();
  const key = device();
  assert.equal((await addPasskey(ada, key)).status, 201);
  const other = visitor();
  const response = key.use(await other("POST", "/sign-in/passkey/options"));
  const signedIn = await other("POST", "/sign-in/passkey", { response });
  assert.equal(signedIn.member.id, me.id);
  assert.equal((await other("GET", "")).status, 200);
  assert.equal((await visitor()("POST", "/sign-in/passkey", { response })).status, 400, "replayed");
});

test("a passkey is refused from another site, without unlocking, or in another team", async () => {
  const { ada, visitor } = await newTeam();
  assert.equal((await addPasskey(ada, device({ origin: "https://evil.test" }))).status, 400);
  assert.equal((await addPasskey(ada, device({ verified: false }))).status, 400);
  const numbered = await ada("POST", "/passkeys/options", {}, "http://127.0.0.1:3001");
  assert.equal(numbered.status, 400, "an address of numbers can't hold a passkey");

  const key = device();
  await addPasskey(ada, key);
  const second = await newTeam();
  const elsewhere = second.visitor();
  const options = await elsewhere("POST", "/sign-in/passkey/options");
  assert.equal((await elsewhere("POST", "/sign-in/passkey", { response: key.use(options) })).status, 404);
  const mixed = { ...key.use(await visitor()("POST", "/sign-in/passkey/options")), id: "unknown" };
  assert.equal((await visitor()("POST", "/sign-in/passkey", { response: mixed })).status, 404);
});

test("a challenge belongs to one person and one purpose", async () => {
  const { ada, join, visitor } = await newTeam();
  const bo = await join("member", "Bo");
  const key = device();
  const forAda = await ada("POST", "/passkeys/options");
  assert.equal((await bo("POST", "/passkeys", { name: "X", response: key.register(forAda) })).status, 400);
  const forSignIn = await visitor()("POST", "/sign-in/passkey/options");
  assert.equal((await ada("POST", "/passkeys", { name: "X", response: key.register(forSignIn) })).status, 400);
});

test("the last way in can't be removed, and removing a person ends theirs", async () => {
  const { ada, join, visitor } = await newTeam();
  const bo = await join("member", "Bo");
  const key = device();
  const { id } = await addPasskey(bo, key);
  assert.equal((await ada("DELETE", `/passkeys/${id}`)).status, 404, "not hers");
  assert.equal((await bo("DELETE", `/passkeys/${id}`)).status, 409);
  const { codes } = await bo("POST", "/recovery-codes");
  assert.equal((await bo("DELETE", `/passkeys/${id}`)).status, 200);
  await ada("DELETE", `/members/${bo.id}`);
  assert.equal((await visitor()("POST", "/sign-in/recovery", { code: codes[0] })).status, 404);
});

test("a recovery code works once, forgives typing, and signs out other devices", async () => {
  const { id, ada, me, visitor } = await newTeam();
  const old = (await ada("POST", "/recovery-codes")).codes;
  const { codes } = await ada("POST", "/recovery-codes");
  assert.equal(new Set(codes).size, 10);
  const db = openTeamDb(path.join(dir, "teams", `${id}.sqlite`));
  assert.ok(!JSON.stringify([db.all("SELECT * FROM recovery_codes"), db.all("SELECT * FROM audit")]).includes(codes[0]));

  const phone = visitor();
  assert.equal((await phone("POST", "/sign-in/recovery", { code: old[0] })).status, 404, "replaced");
  const typed = ` ${codes[0].toUpperCase().replaceAll("-", " ")} `;
  assert.equal((await phone("POST", "/sign-in/recovery", { code: typed })).member.id, me.id);
  assert.equal((await ada("GET", "")).status, 401, "the other device is signed out");
  assert.equal((await visitor()("POST", "/sign-in/recovery", { code: codes[0] })).status, 404, "used");
  assert.equal((await phone("GET", "/sign-in/mine")).codesLeft, 9);
  const { entries } = await phone("GET", "/audit");
  assert.deepEqual(entries[0].detail, { with: "recovery code" });
});

test("guessing stops after fifty wrong tries, for that kind of secret only", async () => {
  const { ada, visitor } = await newTeam();
  const { codes } = await ada("POST", "/recovery-codes");
  for (let i = 0; i < 50; i += 1) {
    assert.equal((await visitor()("POST", "/sign-in/recovery", { code: `no-${i}` })).status, 404);
  }
  assert.equal((await visitor()("POST", "/sign-in/recovery", { code: codes[0] })).status, 429);
  const { token } = await ada("POST", "/sign-in-links");
  assert.equal((await visitor()("POST", "/sign-in", { token })).status, 200);
});

test("signing out one device, all others, or someone you manage", async () => {
  const { ada, me, join, visitor } = await newTeam();
  const phone = visitor();
  await phone("POST", "/sign-in", { token: (await ada("POST", "/sign-in-links")).token });
  const { sessions } = await ada("GET", "/sessions");
  const phoneSession = sessions.find((s) => !s.current).id;
  const bo = await join("member", "Bo");
  assert.equal((await bo("DELETE", `/sessions/${phoneSession}`)).status, 404);
  assert.equal((await bo("DELETE", `/members/${me.id}/sessions`)).status, 403);
  assert.equal((await ada("DELETE", `/members/${me.id}/sessions`)).ended, 1);
  assert.equal((await phone("GET", "")).status, 401);
  assert.equal((await ada("GET", "")).status, 200);
  await ada("DELETE", `/members/${bo.id}/sessions`);
  assert.equal((await bo("GET", "")).status, 401);
});

/* The team's own sign-in */

const settings = () => ({ name: "Lab login", issuer: oidc.issuer, ...CLIENT });

/** Goes to the provider and back. Returns the word the team answered with. */
async function visit(call, body = {}, change = (url) => url) {
  const start = await call("POST", "/sso/start", body);
  if (!start.url) return start.status;
  const sent = await fetch(start.url, { redirect: "manual" });
  const back = change(new URL(sent.headers.get("location")));
  const { location, status } = await call("GET", `/sso/callback${back.search}`);
  assert.equal(status, 303);
  return new URL(location, ORIGIN).searchParams.get("sso");
}

async function ssoTeam() {
  const team = await newTeam();
  assert.equal((await team.ada("POST", "/sso", settings())).status, 200);
  await team.ada("POST", "/recovery-codes");
  assert.equal(await visit(team.ada, { link: true, back: "settings" }), "ok");
  return team;
}

test("nobody sees the sign-in before an admin's own test, and only that admin may require it", async () => {
  const { id, ada, join, visitor } = await newTeam();
  const cy = await join("admin", "Cy");
  const bo = await join("member", "Bo");
  assert.equal((await bo("POST", "/sso", settings())).status, 403);
  await ada("POST", "/sso", settings());
  assert.equal((await visitor()("GET", "/sign-in")).sso, null);
  assert.equal(await visit(visitor()), 404);
  assert.equal(await visit(bo, { link: true }), 404);
  assert.equal((await ada("PATCH", "/sso", { required: true })).status, 409, "not tested");

  assert.equal(await visit(ada, { link: true }), "ok");
  assert.deepEqual((await visitor()("GET", "/sign-in")).sso, { name: "Lab login", required: false });
  assert.equal((await cy("PATCH", "/sso", { required: true })).status, 409, "tested by someone else");
  const locked = await ada("PATCH", "/sso", { required: true });
  assert.match(locked.error, /Missing: Ada/);
  await ada("POST", "/recovery-codes");
  assert.equal((await ada("PATCH", "/sso", { required: true })).sso.required, true);

  const changed = await ada("POST", "/sso", { ...settings(), clientSecret: undefined, clientId: "other" });
  assert.equal(changed.sso.testedAt, null, "a change needs a new test");
  assert.equal(changed.sso.required, false);
  const moved = { ...settings(), issuer: "https://login.example.com", clientSecret: undefined };
  assert.equal((await ada("POST", "/sso", moved)).status, 400, "the secret never follows to a new issuer");
  const db = openTeamDb(path.join(dir, "teams", `${id}.sqlite`));
  assert.ok(!JSON.stringify([db.all("SELECT * FROM sso"), db.all("SELECT * FROM audit")]).includes(CLIENT.clientSecret));
});

test("people are found by their account, never by name, and strangers join only if allowed", async () => {
  const { ada, visitor } = await ssoTeam();
  const again = visitor();
  assert.equal(await visit(again), "ok");
  assert.equal((await again("GET", "")).me.name, "Ada");

  oidc.user = { sub: "u-2", name: "Ada", email: "ada@example.com" };
  assert.equal(await visit(visitor()), "unknown");
  assert.equal((await ada("PATCH", "/sso", { joinRole: "admin" })).status, 400);
  assert.equal((await ada("PATCH", "/sso", { joinRole: "guest" })).status, 200);
  const guest = visitor();
  assert.equal(await visit(guest), "ok");
  const { me } = await guest("GET", "");
  assert.equal(me.role, "guest");
  await ada("DELETE", `/members/${me.id}`);
  assert.equal(await visit(visitor()), "removed", "removal is not undone by signing in again");
});

test("an account can't be linked twice or swapped", async () => {
  const { join } = await ssoTeam();
  const bo = await join("member", "Bo");
  assert.equal(await visit(bo, { link: true }), "taken");
  oidc.user = { sub: "u-3", name: "Bo" };
  assert.equal(await visit(bo, { link: true }), "ok");
  oidc.user = { sub: "u-4", name: "Friend" };
  assert.equal(await visit(bo, { link: true }), "other");
  assert.equal((await bo("DELETE", "/sso/account")).status, 409, "last way in");
});

test("when required, other ways in only lead to linking, except for owners", async () => {
  const { ada, join, visitor } = await ssoTeam();
  const bo = await join("member", "Bo");
  await ada("PATCH", "/sso", { required: true });
  assert.equal((await ada("GET", "")).status, 200);
  assert.equal((await bo("GET", "")).status, 401);
  assert.equal((await bo("POST", "/passkeys/options")).status, 401);
  assert.deepEqual((await bo("GET", "/sign-in")).held, { name: "Bo" });
  const di = await join("admin", "Di");
  assert.equal((await di("GET", "")).status, 401, "a new invite does not go around it");
  assert.equal((await di("PATCH", "/sso", { required: false })).status, 401);

  oidc.user = { sub: "u-5", name: "Someone" };
  assert.equal(await visit(bo, { link: true }), "ok");
  assert.equal((await bo("GET", "")).me.name, "Bo");

  const owner = visitor();
  const { codes } = await ada("POST", "/recovery-codes");
  await owner("POST", "/sign-in/recovery", { code: codes[0] });
  assert.equal((await owner("PATCH", "/sso", { required: false })).status, 200, "owners can always undo it");
});

test("a forged, misdirected, stale or replayed answer signs nobody in", async () => {
  const { visitor } = await ssoTeam();
  const refused = async (claims) => {
    oidc.tamper = (good) => ({ ...good, ...claims });
    assert.equal(await visit(visitor()), "invalid", JSON.stringify(claims));
  };
  const past = Math.floor(Date.now() / 1000) - 600;
  await refused({ aud: "someone-else" });
  await refused({ azp: "someone-else" });
  await refused({ iss: "https://evil.test" });
  await refused({ nonce: "wrong" });
  await refused({ exp: past });
  await refused({ sub: undefined });
  oidc.tamper = (claims) => claims;
  oidc.signingKey = (await generateKeyPair("RS256")).privateKey;
  assert.equal(await visit(visitor()), "invalid", "signed with an unknown key");
  oidc.signingKey = null;

  const one = visitor();
  let used = "";
  assert.equal(await visit(one, {}, (url) => ((used = url.search), url)), "ok");
  const before = oidc.requests;
  assert.match((await one("GET", `/sso/callback${used}`)).location, /sso=expired/, "replayed state");
  assert.equal(oidc.requests, before);

  const { url } = await visitor()("POST", "/sso/start", {});
  const sent = await fetch(url, { redirect: "manual" });
  const victim = await visitor()("GET", `/sso/callback${new URL(sent.headers.get("location")).search}`);
  assert.match(victim.location, /sso=expired/, "an answer for another browser");
});

test("the server does not read addresses inside a network", async () => {
  const calls = [];
  const ctx = { web: { trusted: [], fetch: async (url) => (calls.push(url), new Response("{}")) } };
  for (const address of [
    "http://login.example.com",
    "https://127.0.0.1",
    "https://0x7f.1",
    "https://[::1]",
    "https://169.254.169.254/latest",
    "https://localhost",
    "https://db.internal",
    "https://db.internal.",
    "https://intranet",
    "https://login.example.com:8443",
    "https://user:pass@login.example.com",
    "file:///etc/passwd",
  ]) {
    assert.equal(publicAddress(ctx, address), null, address);
    assert.equal(await fetchJson(ctx, address), null);
  }
  assert.deepEqual(calls, []);
  assert.ok(publicAddress(ctx, "https://login.example.com/tenant"));
  for (const ip of ["10.0.0.1", "169.254.169.254", "::1", "::ffff:10.0.0.1", "fd00::1", "2002:7f00:1::"]) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  assert.ok(isPublicIp("93.184.216.34") && isPublicIp("2606:4700::1111"));

  const answers = [
    new Response(null, { status: 302, headers: { location: "https://localhost" } }),
    new Response(`{"a":"${"x".repeat(300_000)}"}`),
    new Response("[]"),
    new Response("not json"),
  ];
  ctx.web.fetch = async () => answers.shift();
  for (let i = 0; i < 4; i += 1) assert.equal(await fetchJson(ctx, "https://login.example.com"), null);
});
