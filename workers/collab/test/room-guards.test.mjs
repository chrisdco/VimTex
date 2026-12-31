import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, test } from "node:test";
import * as encoding from "lib0/encoding";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import "../../../evals/alias.mjs";

/** What a room takes from people it knows nothing about. */

registerHooks({
  resolve: (name, context, next) =>
    name === "cloudflare:workers"
      ? {
          url: "data:text/javascript,export class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env}}",
          shortCircuit: true,
        }
      : next(name, context),
});
globalThis.WebSocket ??= class {};
const { default: worker, RoomObject } = await import("../src/index.ts");

const ID = "guardroom1";
let env;
let rooms;

function openRoom() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...values) {
      if (values.length === 0 && /;\s*\S/.test(query)) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const bound = values.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v));
      const rows = db.prepare(query).all(...bound);
      return { toArray: () => rows };
    },
  };
  const sockets = [];
  const ctx = {
    storage: { sql, setAlarm: async () => {}, deleteAlarm: async () => {} },
    getWebSockets: () => sockets,
    blockConcurrencyWhile: (run) => run(),
  };
  return { db, sockets, object: new RoomObject(ctx, env) };
}

function join(room, role) {
  let kept = { role, awarenessIds: [] };
  const ws = {
    readyState: 1,
    sent: [],
    closed: null,
    send: (data) => ws.sent.push(data),
    close: (code) => (ws.closed ??= code),
    serializeAttachment: (next) => (kept = next),
    deserializeAttachment: () => kept,
  };
  room.sockets.push(ws);
  return ws;
}

const room = () => rooms.get(ID);

function ask(method, path, body, headers = {}) {
  return worker.fetch(
    new Request(`https://rooms.test/api/rooms/${ID}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body, duplex: "half" }),
    }),
    env,
  );
}

async function claim() {
  const { edit, owner } = await (await ask("POST", "/capabilities", "{}")).json();
  return { "x-vimtex-edit": edit, "x-vimtex-owner": owner };
}

beforeEach(() => {
  rooms = new Map();
  env = {
    ROOM_SECRET: "test",
    ROOM: {
      idFromName: (name) => name,
      get: (name) => {
        if (!rooms.has(name)) rooms.set(name, openRoom());
        return { fetch: (request) => rooms.get(name).object.fetch(request) };
      },
    },
  };
});

test("two first requests at once leave the first key working", async () => {
  let finish;
  const slow = new ReadableStream({
    start(controller) {
      finish = () => {
        controller.enqueue(new TextEncoder().encode("{}"));
        controller.close();
      };
    },
  });
  // Straight to the room: it must not count on the Worker having read the body.
  const stub = env.ROOM.get(ID);
  const second = stub.fetch(
    new Request(`https://room/api/rooms/${ID}/capabilities`, {
      method: "POST",
      body: slow,
      duplex: "half",
    }),
  );
  const first = await claim();
  finish();
  assert.equal((await second).status, 403);
  assert.equal((await ask("GET", "/snapshots", undefined, first)).status, 200);
});

test("asking about a room nobody made stores nothing", async () => {
  const meta = await (await ask("GET", "/meta")).json();
  assert.equal(meta.hasEditAcl, false);
  assert.equal(meta.expired, false);
  assert.equal((await (await ask("GET", "/capabilities")).json()).hasEditAcl, false);
  assert.equal((await ask("GET", "/snapshots")).status, 403);
  assert.equal((await ask("POST", "/snapshots", "{}")).status, 403);
  assert.equal((await ask("PATCH", "/meta", "{}")).status, 403);
  assert.equal((await ask("POST", "/unlock", "{}")).status, 200);
  const tables = () => room().db.prepare("SELECT name FROM sqlite_master").all().length;
  assert.equal(tables(), 0);
  const key = await claim();
  assert.ok(tables() > 0);
  assert.equal((await ask("GET", "/snapshots", undefined, key)).status, 200);
});

test("a request has a size limit, with or without a stated length", async () => {
  const long = JSON.stringify({ x: "a".repeat(100_000) });
  assert.equal((await ask("POST", "/capabilities", long)).status, 413);
  assert.equal((await ask("POST", "/capabilities", new Blob([long]).stream())).status, 413);
  const huge = JSON.stringify({ text: "a".repeat(11_000_000) });
  assert.equal((await ask("POST", "/snapshots", huge)).status, 413);
  const key = await claim();
  const whole = JSON.stringify({ text: "\\alpha\n".repeat(200_000) });
  assert.equal((await ask("POST", "/snapshots", whole, key)).status, 201);
});

test("the whole note can be asked for only a few times a second", async () => {
  await claim();
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  syncProtocol.writeSyncStep1(encoder, new Y.Doc());
  const message = encoding.toUint8Array(encoder).slice().buffer;
  const ws = join(room(), "view");
  await room().object.webSocketMessage(ws, message);
  assert.equal(ws.closed, null);
  for (let i = 0; i < 50; i += 1) await room().object.webSocketMessage(ws, message);
  assert.equal(ws.closed, 4029);
  assert.ok(ws.sent.length <= 10, `${ws.sent.length} copies`);
});

test("a version keeps a short name for its author and kind", async () => {
  const key = await claim();
  const body = JSON.stringify({
    text: "a",
    kind: "k".repeat(5_000),
    createdBy: { name: "n".repeat(5_000), clientId: "x".repeat(5_000) },
  });
  const { snapshot } = await (await ask("POST", "/snapshots", body, key)).json();
  assert.ok(JSON.stringify(snapshot).length < 600);
});

test("saving a version fails out loud when pinned ones fill the room", async () => {
  const key = await claim();
  for (let i = 0; i < 100; i += 1) {
    const { snapshot } = await (
      await ask("POST", "/snapshots", JSON.stringify({ text: `t${i}` }), key)
    ).json();
    await ask("PATCH", `/snapshots/${snapshot.id}`, `{"pinned":true}`, key);
  }
  const saved = await ask("POST", "/snapshots", `{"text":"new"}`, key);
  assert.equal(saved.status, 507);
  const { error } = await saved.json();
  assert.match(error, /pinned/);
  const { snapshots } = await (await ask("GET", "/snapshots", undefined, key)).json();
  const restored = await ask(
    "POST",
    `/snapshots/${snapshots[0].id}`,
    `{"checkpointCurrent":true,"currentText":"live"}`,
    key,
  );
  assert.equal(restored.status, 507, "no restore without the copy it promises");
  assert.equal((await restored.json()).error, error);
});

test("a new password ends what the old one opened", async () => {
  const key = await claim();
  const set = async (password, headers) =>
    (await ask("PATCH", "/meta", JSON.stringify({ password }), headers)).json();
  const before = join(room(), "edit");
  const { authToken: first } = await set("first password", key);
  assert.equal(before.closed, 4004, "those inside have to unlock too");
  const old = { ...key, "x-vimtex-auth": first };
  assert.equal((await ask("GET", "/snapshots", undefined, old)).status, 200);
  const { authToken: second } = await set("second password", old);
  assert.equal((await ask("GET", "/snapshots", undefined, old)).status, 401);
  const fresh = { ...key, "x-vimtex-auth": second };
  assert.equal((await ask("GET", "/snapshots", undefined, fresh)).status, 200);
  const after = join(room(), "edit");
  assert.equal((await ask("PATCH", "/meta", `{"ttl":"7d"}`, fresh)).status, 200);
  assert.equal((await ask("PATCH", "/meta", `{"clearPassword":true}`, fresh)).status, 200);
  assert.equal(after.closed, null, "other settings leave people in");
});

test("making rooms has a limit, and rooms already made stay open to all", async () => {
  const key = await claim();
  env.ROOM_RATE_LIMITER = { limit: async () => ({ success: false }) };
  assert.equal((await ask("POST", "/capabilities", "{}", key)).status, 200);
  const saved = await ask("POST", "/snapshots", `{"text":"a"}`, key);
  const { snapshot } = await saved.json();
  assert.equal((await ask("POST", `/snapshots/${snapshot.id}/fork`, "{}", key)).status, 429);
  assert.equal(rooms.size, 1, "no copy was started");
  rooms.clear();
  assert.equal((await ask("POST", "/capabilities", "{}")).status, 429);
  assert.equal(room().db.prepare("SELECT name FROM sqlite_master").all().length, 0);
});

/** Counts like Cloudflare's, without the minute running out. */
function counter(max) {
  const seen = new Map();
  return {
    limit: async ({ key }) => {
      seen.set(key, (seen.get(key) ?? 0) + 1);
      return { success: seen.get(key) <= max };
    },
  };
}
const from = (ip) => ({ "cf-connecting-ip": ip });

test("someone guessing the password doesn't keep the others out", async () => {
  const key = await claim();
  await ask("PATCH", "/meta", `{"password":"right password"}`, key);
  env.VISITOR_RATE_LIMITER = counter(10);
  const unlock = async (password, ip) =>
    (await ask("POST", "/unlock", JSON.stringify({ password }), from(ip))).status;
  for (let i = 0; i < 10; i += 1) assert.equal(await unlock(`guess ${i}`, "192.0.2.1"), 401);
  assert.equal(await unlock("right password", "192.0.2.1"), 429);
  assert.equal(await unlock("right password", "192.0.2.2"), 200);
  // The addresses of one home are one visitor.
  for (let i = 0; i < 10; i += 1) await unlock("guess", `2001:db8:0:7::${i + 1}`);
  assert.equal(await unlock("right password", "2001:db8:0:7:aaaa::1"), 429);
  assert.equal(await unlock("right password", "2001:db8:0:8::1"), 200);
});

test("one visitor making rooms doesn't use up everyone's", async () => {
  env.VISITOR_RATE_LIMITER = counter(3);
  env.ROOM_RATE_LIMITER = counter(5);
  const make = async (ip) => {
    rooms.clear();
    return (await ask("POST", "/capabilities", "{}", from(ip))).status;
  };
  const one = [];
  for (let i = 0; i < 20; i += 1) one.push(await make("192.0.2.1"));
  assert.deepEqual([...new Set(one)], [200, 429]);
  assert.equal(await make("192.0.2.2"), 200);
});

test("an edit link can't change the password or expiry, the maker can", async () => {
  const key = await claim();
  const link = { "x-vimtex-edit": key["x-vimtex-edit"] };
  assert.equal((await ask("PATCH", "/meta", `{"password":"mine now!"}`, link)).status, 403);
  assert.equal((await ask("PATCH", "/meta", `{"ttl":"1h"}`, { ...link, "x-vimtex-owner": "x" })).status, 403);
  assert.equal((await (await ask("POST", "/capabilities", "{}", link)).json()).owner, undefined);
  assert.equal((await ask("PATCH", "/meta", `{"ttl":"7d"}`, key)).status, 200);
  const meta = await (await ask("GET", "/meta")).json();
  assert.equal(meta.hasOwner, true);
  // A room from before this has no maker on record, so its links keep that power.
  room().db.exec("UPDATE room_meta SET owner_hash = NULL");
  assert.equal((await ask("PATCH", "/meta", `{"ttl":"7d"}`, link)).status, 200);
});

test("a view link shows the note, not its earlier versions", async () => {
  const key = await claim();
  const { viewToken } = await (
    await ask("POST", "/capabilities", `{"includeViewToken":true}`, key)
  ).json();
  const { snapshot } = await (await ask("POST", "/snapshots", `{"text":"taken out"}`, key)).json();
  const view = { "x-vimtex-view": viewToken };
  const list = await ask("GET", "/snapshots", undefined, view);
  assert.equal(list.status, 200, "readers ask here whether their link works");
  assert.deepEqual((await list.json()).snapshots, []);
  assert.equal((await ask("GET", `/snapshots/${snapshot.id}`, undefined, view)).status, 403);
  assert.equal((await ask("POST", `/snapshots/${snapshot.id}/diff`, "{}", view)).status, 403);
  assert.equal((await ask("GET", `/snapshots/${snapshot.id}`, undefined, key)).status, 200);
});

test("a failure is logged with its place in the code, not its message", async (t) => {
  const key = await claim();
  const lines = [];
  t.mock.method(console, "error", (line) => lines.push(JSON.parse(line)));
  room().object.listSnaps = () => {
    throw new RangeError("Bad line\n    at \\secret{note}");
  };
  assert.equal((await ask("GET", "/snapshots", undefined, key)).status, 500);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].error, "RangeError");
  assert.match(lines[0].at, /room-guards\.test\.mjs/);
  assert.ok(!JSON.stringify(lines).includes("secret"));
});
