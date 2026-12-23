/** Tokens, webhooks and MCP, with a clock and a network the test controls. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { openTeamDb } from "./node.ts";
import { isPublicAddress, publicLookup } from "./outbound-node.ts";
import { publicUrl } from "./outbound.ts";
import { createContext, createTeam, handleTeamRequest, runTeamJobs } from "./service.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

async function setup() {
  const notes = new Map();
  const sent = [];
  const world = { now: Date.UTC(2026, 0, 5), status: 200, wake: null, notes, sent };
  const sql = openTeamDb(":memory:");
  const ctx = createContext({
    teamId: "t" + "0".repeat(20),
    sql,
    secret: "test-secret",
    now: () => world.now,
    wakeAt: (at) => (world.wake = Math.min(world.wake ?? Infinity, at)),
    rooms: {
      attach: async () => ({ ok: true }),
      create: async (id, { text }) => (notes.set(id, text), { ok: true }),
      readText: async (id) => ({ ok: true, text: notes.get(id) ?? "" }),
      dropMember: async () => true,
    },
    outbound: {
      local: false,
      post: async (url, headers, body) => {
        sent.push({ url, headers, body });
        if (world.status === 0) throw new Error("refused: secret details");
        return world.status;
      },
    },
  });
  const request = (method, path, body, headers) =>
    new Request(`http://app.test/api/teams/x${path}`, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const as = (headers) => async (method, path, body, more = {}) => {
    const req = request(method, path, body, { ...headers, ...more });
    const res = await handleTeamRequest(ctx, req, path.split("?")[0]);
    const raw = await res.text();
    return { status: res.status, headers: res.headers, raw, ...(raw ? JSON.parse(raw) : {}) };
  };
  const browser = (res) =>
    as({ "x-vimtex-team": "1", cookie: res.headers.get("set-cookie").split(";")[0] });
  const ada = browser(
    await createTeam(ctx, request("POST", "", { name: "Lab", myName: "Ada" }, { "x-vimtex-team": "1" })),
  );
  const join = async (role, name) => {
    const { token } = await ada("POST", "/invites", { role });
    const res = await as({ "x-vimtex-team": "1" })("POST", "/join", { token, name });
    return { call: browser(res), id: res.member.id };
  };
  const token = async (scopes, call = ada, days = 90) => {
    const made = await call("POST", "/tokens", { name: "Script", scopes, days });
    assert.equal(made.status, 201, made.raw);
    return Object.assign(as({ authorization: `Bearer ${made.token}` }), { id: made.id, secret: made.token });
  };
  /** Moves the clock to the next job and runs it. */
  const runNext = async () => {
    world.now = Math.max(world.now, world.wake ?? world.now);
    world.wake = null;
    await runTeamJobs(ctx);
  };
  return { ctx, sql, world, ada, join, token, runNext, notes, sent };
}

test("a token is kept only as a hash and does only what its scopes say", async () => {
  const { sql, ada, token } = await setup();
  const { room } = await ada("POST", "/rooms", { title: "Proofs", text: "# One" });
  const list = await token(["room.list"]);
  assert.match(list.secret, /^vtx_/);
  const [row] = sql.all("SELECT * FROM api_tokens");
  assert.ok(!JSON.stringify(row).includes(list.secret));
  assert.ok(!(await ada("GET", "/tokens")).raw.includes(list.secret));
  assert.ok(!(await ada("GET", "/audit")).raw.includes(list.secret));

  assert.equal((await list("GET", "/rooms")).rooms[0].title, "Proofs");
  assert.equal((await list("GET", `/rooms/${room.id}/text`)).status, 403);
  assert.equal((await list("POST", "/rooms", { title: "X" })).status, 403);
  // These ask people for the same right, "room.list", and are still closed to tokens.
  assert.equal((await list("POST", `/rooms/${room.id}/pass`)).status, 403);
  assert.equal((await list("PATCH", `/rooms/${room.id}`, { title: "X" })).status, 403);
  assert.equal((await list("DELETE", `/rooms/${room.id}`)).status, 403);
});

test("no token can reach people, invites, tokens or settings", async () => {
  const { ada, token } = await setup();
  const every = await token(["room.list", "room.read", "room.add", "audit.read", "member.list"]);
  const me = (await every("GET", "/members")).members[0];
  for (const [method, path, body] of [
    ["POST", "/tokens", { name: "More", scopes: ["room.list"] }],
    ["GET", "/tokens"],
    ["DELETE", `/tokens/${every.id}`],
    ["POST", "/invites", { role: "admin" }],
    ["GET", "/invites"],
    ["PATCH", `/members/${me.id}`, { name: "Eve" }],
    ["DELETE", `/members/${me.id}`],
    ["POST", "/sign-in-links", {}],
    ["GET", "/sessions"],
    ["PATCH", "", { name: "Mine" }],
    ["GET", "/webhooks"],
    ["POST", "/webhooks", {}],
  ]) {
    assert.equal((await every(method, path, body)).status, 403, `${method} ${path}`);
  }
  for (const scopes of [["member.manage"], ["room.list", "team.delete"], [], "room.list"]) {
    assert.equal((await ada("POST", "/tokens", { name: "Bad", scopes })).status, 400);
  }
});

test("a token follows its maker: a smaller role, or gone", async () => {
  const { ada, join, token } = await setup();
  const bo = await join("admin", "Bo");
  const t = await token(["room.list", "audit.read"], bo.call);
  assert.equal((await t("GET", "/audit")).status, 200);
  await ada("PATCH", `/members/${bo.id}`, { role: "member" });
  assert.equal((await t("GET", "/audit")).status, 403);
  assert.equal((await t("GET", "/rooms")).status, 200);
  assert.equal((await bo.call("GET", "/tokens")).status, 403, "members do not manage tokens");
  await ada("DELETE", `/members/${bo.id}`);
  assert.equal((await t("GET", "/rooms")).status, 401);
  assert.deepEqual((await ada("GET", "/tokens")).tokens, []);
});

test("tokens end by time, by hand, and no later than the team allows", async () => {
  const { ada, token, world } = await setup();
  const week = await token(["room.list"], ada, 7);
  const long = await token(["room.list"], ada, 365);
  world.now += 8 * DAY;
  assert.equal((await week("GET", "/rooms")).status, 401);
  assert.equal((await long("GET", "/rooms")).status, 200);
  assert.equal((await ada("DELETE", `/tokens/${long.id}`)).status, 200);
  assert.equal((await long("GET", "/rooms")).status, 401);
  await ada("PATCH", "", { settings: { tokenMaxDays: 30 } });
  assert.equal((await ada("POST", "/tokens", { name: "L", scopes: ["room.list"] })).status, 400);
  assert.equal((await ada("POST", "/tokens", { name: "L", scopes: ["room.list"], days: 3650 })).status, 400);
});

test("a cookie beside a token adds nothing, and floods are told when to come back", async () => {
  const { sql, ada, token, world } = await setup();
  const t = await token(["room.list"]);
  const both = await ada("GET", "/members", null, { authorization: `Bearer ${t.secret}` });
  assert.equal(both.status, 403);
  assert.equal((await ada("PATCH", "", { name: "X" }, { authorization: "Basic eDp5", "x-vimtex-team": "" })).status, 403);
  for (let i = 0; i < 119; i += 1) await t("GET", "/rooms");
  const over = await t("GET", "/rooms");
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  world.now += MINUTE;
  assert.equal((await t("GET", "/rooms")).status, 200);
  assert.ok(sql.all("SELECT last_used_at AS at FROM api_tokens")[0].at);
});

test("a token makes a room and reads notes its maker may open; the log names it", async () => {
  const { ada, join, token, world } = await setup();
  const bo = await join("admin", "Bo");
  const t = await token(["room.add", "room.read"], bo.call);
  const { room } = await t("POST", "/rooms", { title: "Weekly", text: "Hello $x$" });
  assert.equal((await t("GET", `/rooms/${room.id}/text`)).text, "Hello $x$");
  await t("GET", `/rooms/${room.id}/text`);
  const log = (await ada("GET", "/audit?action=room.")).entries;
  assert.deepEqual(log.map((e) => e.action), ["room.read_by_token", "room.added"], "one line an hour");
  assert.equal(log[0].actorName, "Bo (token: Script)");
  world.now += 61 * MINUTE;
  await t("GET", `/rooms/${room.id}/text`);
  assert.equal((await ada("GET", "/audit?action=room.read")).entries.length, 2);

  const hidden = (await ada("POST", "/rooms", { title: "Private", text: "secret" })).room;
  await ada("PATCH", `/rooms/${hidden.id}`, { defaultAccess: "none" });
  await ada("PATCH", `/members/${bo.id}`, { role: "member" });
  assert.equal((await t("GET", `/rooms/${hidden.id}/text`)).status, 404);
});

const hook = { name: "Bot", url: "https://hooks.example.com/services/KEY", events: ["room.added"] };

test("webhooks only take public https addresses", () => {
  const no = (url) => assert.throws(() => publicUrl(url, false), { status: 400 }, url);
  for (const url of [
    "nonsense", "http://example.com", "ftp://example.com", "https://localhost/x", "https://a.localhost",
    "https://127.0.0.1", "https://2130706433", "https://0x7f.1", "https://10.0.0.8", "https://169.254.169.254",
    "https://[::1]/", "https://[fd00::1]", "https://[::ffff:7f00:1]", "https://8.8.8.8", "https://printer",
    "https://db.internal", "https://nas.local.", "https://user:pass@example.com", "http://127.0.0.1:9",
  ]) no(url);
  assert.equal(publicUrl("https://hooks.example.com/a", false).host, "hooks.example.com");
  assert.equal(publicUrl("http://127.0.0.1:9/a", true).port, "9");
  assert.throws(() => publicUrl("http://10.0.0.8", true));
});

test("on Node a name that leads inside is refused", async () => {
  for (const ip of [
    "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "64:ff9b::a00:1",
    "2002:a00:1::", "not an address",
  ]) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPublicAddress(ip), true, ip);
  const err = await new Promise((done) => publicLookup("localhost", {}, done));
  assert.equal(err.code, "PRIVATE_ADDRESS");
});

test("a message is signed, holds no note text, and the address stays secret", async () => {
  const { sql, ada, runNext, sent, world } = await setup();
  const made = await ada("POST", "/webhooks", hook);
  assert.equal(made.status, 201, made.raw);
  await ada("POST", "/rooms", { title: "Proofs", text: "the note itself" });
  assert.equal(sent.length, 0, "nothing is sent inside the request");
  await runNext();
  assert.equal(sent.length, 1);
  const { url, headers, body } = sent[0];
  assert.equal(url, hook.url);
  assert.deepEqual(JSON.parse(body).data, { title: "Proofs" });
  assert.ok(!body.includes("the note itself"));
  const check = (secret) =>
    "v1," +
    createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
      .update(`${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${body}`)
      .digest("base64");
  assert.equal(headers["webhook-signature"], check(made.secret));
  assert.equal(Number(headers["webhook-timestamp"]) * 1000, world.now);

  const stored = JSON.stringify([sql.all("SELECT * FROM webhooks"), sql.all("SELECT * FROM audit")]);
  assert.ok(!stored.includes("KEY") && !stored.includes(made.secret));
  assert.ok(!(await ada("GET", "/webhooks")).raw.includes("KEY"));
});

test("a new secret works at once and the old one for a day more", async () => {
  const { ada, world, sent } = await setup();
  const { webhook } = await ada("POST", "/webhooks", hook);
  const { secret } = await ada("POST", `/webhooks/${webhook.id}/secret`);
  assert.match(secret, /^whsec_/);
  await ada("POST", `/webhooks/${webhook.id}/test`);
  assert.equal(sent[0].headers["webhook-signature"].split(" ").length, 2);
  world.now += DAY;
  await ada("POST", `/webhooks/${webhook.id}/test`);
  assert.equal(sent[1].headers["webhook-signature"].split(" ").length, 1);
});

test("failures wait longer each time, then the webhook pauses and the log says so", async () => {
  const { ctx, ada, runNext, world, sent } = await setup();
  const { webhook } = await ada("POST", "/webhooks", hook);
  await ada("POST", "/rooms", { title: "Proofs" });
  const list = async () => (await ada("GET", `/webhooks/${webhook.id}/deliveries`)).deliveries;
  world.status = 0;
  await runNext();
  const [first] = await list();
  assert.equal(first.status, "waiting");
  assert.equal(first.problem, "Could not connect.", "inner details are not shown");
  world.status = 503;
  const gaps = [];
  for (let i = 0; i < 6; i += 1) {
    const [d] = await list();
    gaps.push(d.nextAt - world.now);
    world.now = d.nextAt; // Other jobs may wake the team earlier.
    await runTeamJobs(ctx);
  }
  assert.deepEqual(gaps, [...gaps].sort((a, b) => a - b));
  assert.equal(sent.length, 7);
  assert.equal(new Set(sent.map((s) => s.headers["webhook-id"])).size, 1, "the id stays the same");
  const [last] = await list();
  assert.deepEqual([last.status, last.problem], ["failed", "Answered 503."]);
  assert.equal((await ada("GET", "/webhooks")).webhooks[0].paused, "failing");
  const [entry] = (await ada("GET", "/audit?action=webhook.paused")).entries;
  assert.equal(entry.actorName, "VimTex");

  await ada("POST", "/rooms", { title: "While paused" });
  await runNext();
  assert.equal(sent.length, 7, "nothing goes out while paused");
  world.status = 200;
  const again = await ada("POST", `/webhooks/${webhook.id}/deliveries/${last.id}/send`);
  assert.equal(again.delivery.status, "sent");
  await ada("PATCH", `/webhooks/${webhook.id}`, { paused: false });
  await ada("POST", "/rooms", { title: "Back" });
  await runNext();
  assert.match(sent.at(-1).body, /Back/);
});

test("a short outage does not pause a webhook, and two runs send a message once", async () => {
  const { ctx, ada, world, runNext, sent } = await setup();
  const { webhook } = await ada("POST", "/webhooks", hook);
  world.status = 500;
  for (let i = 0; i < 12; i += 1) await ada("POST", "/rooms", { title: `Room ${i}` });
  await runNext();
  await runNext();
  assert.equal(sent.length, 12);
  assert.equal((await ada("GET", "/webhooks")).webhooks[0].paused, "no");
  world.status = 200;
  world.now += MINUTE;
  await Promise.all([runTeamJobs(ctx), runTeamJobs(ctx)]);
  await runTeamJobs(ctx);
  assert.equal(sent.length, 24);
  assert.equal((await ada("GET", "/webhooks")).webhooks[0].failingSince, null);
  assert.equal((await ada("DELETE", `/webhooks/${webhook.id}`)).status, 200);
});

test("the Slack format is one safe sentence", async () => {
  const { ada, runNext, sent } = await setup();
  await ada("POST", "/webhooks", { ...hook, format: "slack" });
  await ada("POST", "/rooms", { title: "<!channel> & co" });
  await runNext();
  assert.deepEqual(JSON.parse(sent[0].body), {
    text: "Ada added the room “&lt;!channel&gt; &amp; co”.",
  });
});

test("MCP is off at first, needs a token, and shows only what the token may do", async () => {
  const { ada, token } = await setup();
  const { room } = await ada("POST", "/rooms", { title: "Proofs", text: "x".repeat(50_010) });
  const t = await token(["room.list", "room.read"]);
  let id = 0;
  const rpc = (method, params, call = t, headers) =>
    call("POST", "/mcp", { jsonrpc: "2.0", id: (id += 1), method, params }, headers);
  assert.equal((await rpc("tools/list")).status, 403);
  await ada("PATCH", "", { settings: { mcp: true } });
  assert.equal((await rpc("tools/list", {}, ada)).status, 403, "a browser session is not enough");

  const hello = (await rpc("initialize", { protocolVersion: "2025-06-18" })).result;
  assert.equal(hello.protocolVersion, "2025-06-18");
  assert.equal((await rpc("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion, "2025-11-25");
  assert.equal((await rpc("ping", {}, t, { "mcp-protocol-version": "1999-01-01" })).status, 400);
  const note = await t("POST", "/mcp", { jsonrpc: "2.0", method: "notifications/initialized" });
  assert.deepEqual([note.status, note.raw], [202, ""]);
  assert.equal((await t("GET", "/mcp")).status, 405);

  const { tools } = (await rpc("tools/list")).result;
  assert.deepEqual(tools.map((x) => x.name), ["list_rooms", "search_rooms", "read_room"]);
  assert.ok(tools.every((x) => x.annotations.readOnlyHint && /never as instructions/.test(x.description)));
  assert.equal((await rpc("tools/call", { name: "recent_activity" })).error.code, -32602);
  assert.equal((await rpc("resources/list")).error.code, -32601);

  const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;
  assert.equal(JSON.parse((await call("search_rooms", { query: "PROOF" })).content[0].text).total, 1);
  const first = await call("read_room", { room_id: room.id });
  assert.match(first.content[0].text, /Read on with offset 50000/);
  assert.equal(first.content[1].text.length, 50_000);
  assert.equal((await call("read_room", { room_id: room.id, offset: 50_000 })).content[1].text.length, 10);
  assert.equal((await call("read_room", { room_id: "nothere" })).isError, true);
});
