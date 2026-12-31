// Trash, export and team deletion on the real Worker, run locally under its
// production config. Nothing here touches a Cloudflare account.
//   node scripts/smoke-cf-data.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-smoke-data-"));
const PORT = Number(process.env.SMOKE_PORT ?? 5365);
const BASE = `http://127.0.0.1:${PORT}`;
const ORIGIN = "https://vimtex.example";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let worker;
let log = "";

async function start() {
  const env = path.join(tmp, "worker.env");
  fs.writeFileSync(env, `ROOM_SECRET=smoke-room-secret\nALLOWED_ORIGINS=${ORIGIN}\n`);
  worker = spawn(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js", "dev", "-c", "workers/collab/wrangler.jsonc",
      "--env", "production", "--env-file", env, "--port", String(PORT),
      "--inspector-port", String(PORT + 1), "--persist-to", path.join(tmp, "state"),
    ],
    { cwd: root, stdio: "pipe", detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
  );
  for (const stream of [worker.stdout, worker.stderr]) stream.on("data", (d) => (log += d));
  for (let i = 0; i < 60; i += 1) {
    const health = await fetch(`${BASE}/healthz`).then((r) => r.json(), () => null);
    if (health) return assert.equal(health.storage, true, "healthz asks a real database");
    await sleep(1000);
  }
  throw new Error("The Worker never became ready");
}

async function stop() {
  const signal = (name) => {
    try {
      process.kill(-worker.pid, name);
    } catch (error) {
      if (error.code !== "ESRCH") throw error; // already gone
    }
  };
  const done = new Promise((resolve) => worker.once("exit", resolve));
  signal("SIGTERM");
  if (worker.exitCode === null && worker.signalCode === null) await Promise.race([done, sleep(5000)]);
  signal("SIGKILL");
}

let cookie = "";
async function api(method, url, body, more = {}) {
  const res = await fetch(`${BASE}/api/${url}`, {
    method,
    headers: { "x-vimtex-team": "1", origin: ORIGIN, "content-type": "application/json", cookie, ...more },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { status: res.status, ...(await res.json()) };
}

function connect(room, params) {
  class BrowserSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, { origin: ORIGIN });
    }
  }
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`ws://127.0.0.1:${PORT}`, room, doc, {
    params, WebSocketPolyfill: BrowserSocket, disableBc: true,
  });
  return { provider, doc, text: doc.getText("codemirror"), synced: new Promise((r) => provider.once("sync", r)) };
}

async function until(check, label) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail(label);
}

/** Every SQLite file of one kind of object. */
function databases(kind) {
  const dir = path.join(tmp, "state", "v3", "do");
  return fs
    .readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => f.includes(kind) && f.endsWith(".sqlite") && !f.endsWith("metadata.sqlite"))
    .map((f) => path.join(dir, f));
}

/** A view-only member, and then one who was removed, against a room with a drawing. */
async function drawings(at, room) {
  const stroke = { c: 1, p: [10, 10, 200, 100] };
  const path = `${BASE}/api/rooms/${room.id}/snapshots`;
  const owner = cookie;
  const me = connect(room.id, { pass: (await api("POST", `${at}/rooms/${room.id}/pass`)).pass });
  await me.synced;
  me.text.insert(0, "[sketch:ab12]\n");
  me.doc.getMap("sketches").set("ab12/a", stroke);
  await until(
    async () => (await api("GET", `${at}/export/rooms`)).rooms.find((r) => r.id === room.id).sketches?.ab12,
    "the export has the drawing",
  );
  const { snapshot } = await fetch(path, {
    method: "POST",
    headers: { origin: ORIGIN, "x-vimtex-pass": (await api("POST", `${at}/rooms/${room.id}/pass`)).pass },
    body: JSON.stringify({ text: "[sketch:ab12]\n" }),
  }).then((r) => r.json());

  await api("PATCH", `${at}/rooms/${room.id}`, { defaultAccess: "view", linkPolicy: "off" });
  const { token } = await api("POST", `${at}/invites`, { role: "member" });
  cookie = "";
  const joined = await api("POST", `${at}/join`, { token, name: "Bo" });
  assert.ok(joined.status < 300, joined.error);
  const { pass, access } = await api("POST", `${at}/rooms/${room.id}/pass`);
  assert.equal(access, "view");
  const tries = async (creds) => {
    const ask = async (method, end, body) =>
      (await fetch(`${path}${end}`, {
        method,
        headers: { origin: ORIGIN, ...creds },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })).status;
    return [
      await ask("GET", ""), await ask("GET", `/${snapshot.id}`),
      await ask("POST", `/${snapshot.id}/diff`, { liveText: "" }), await ask("POST", "", { text: "x" }),
      await ask("POST", `/${snapshot.id}/fork`, {}), await ask("POST", `/${snapshot.id}`, {}),
    ];
  };
  const byPass = { "x-vimtex-pass": pass };
  assert.deepEqual(await tries(byPass), [200, 200, 200, 403, 403, 403], "a reader reads only");
  assert.deepEqual(await tries({ "x-vimtex-edit": room.edit }), Array(6).fill(403), "links are off");
  const bo = connect(room.id, { pass });
  await bo.synced;
  assert.deepEqual(bo.doc.getMap("sketches").toJSON(), { "ab12/a": stroke });
  bo.doc.getMap("sketches").set("ab12/b", stroke);
  await sleep(500);
  assert.equal(me.doc.getMap("sketches").size, 1, "a reader can't draw");

  cookie = owner;
  const { members } = await api("GET", `${at}/members`);
  bo.provider.shouldConnect = false;
  await api("DELETE", `${at}/members/${members.find((m) => m.name === "Bo").id}`);
  await until(() => !bo.provider.wsconnected, "a removed member is out");
  assert.deepEqual(await tries(byPass), Array(6).fill(401), "and stays out");
  const again = connect(room.id, { pass });
  await sleep(700);
  assert.equal(again.doc.store.clients.size, 0, "nothing is sent to an old pass");
  for (const { provider } of [me, bo, again]) provider.destroy();
}

/** Out of the team with a key made in the browser, and back in with it. */
async function outAndBack(at, room) {
  const key = "k".repeat(32);
  const { edit } = await api("DELETE", `${at}/rooms/${room.id}`, undefined, { "x-vimtex-edit": key });
  assert.equal(edit, key, "the room took the key it was given");
  const old = connect(room.id, { edit: room.edit });
  const person = connect(room.id, { edit });
  await person.synced;
  assert.equal(person.text.toString(), "private text 2", "the text came along");
  assert.equal(old.doc.store.clients.size, 0, "the old link stopped");
  person.text.insert(0, "more ");
  await sleep(300);
  assert.equal((await api("POST", `${at}/rooms`, { roomId: room.id, title: "Back", edit })).status, 201);
  const { rooms } = await api("GET", `${at}/export/rooms`);
  assert.equal(rooms.find((r) => r.id === room.id).text, "more private text 2");
  for (const { provider } of [old, person]) provider.destroy();
}

/** People keep typing while the room runs out. */
async function expiry() {
  const id = `smokeexpiry${Date.now().toString(16)}`;
  const { edit, owner } = await api("POST", `rooms/${id}/capabilities`, {});
  const people = Array.from({ length: 4 }, () => connect(id, { edit }));
  await Promise.all(people.map((p) => p.synced));
  const set = { "x-vimtex-edit": edit, "x-vimtex-owner": owner };
  assert.equal((await api("PATCH", `rooms/${id}/meta`, { expiresAt: Date.now() + 1500 }, set)).status, 200);
  const typing = setInterval(() => people.forEach((p) => p.text.insert(0, "late ")), 15);
  await until(() => people.every((p) => !p.provider.wsconnected), "everyone is out of an expired room");
  clearInterval(typing);
  for (const { provider } of people) provider.destroy();
  // Longer than the room waits before it saves. The end of the run looks for text.
  await sleep(3000);
}

/** Search reads notes by alarm; a handout makes its copies and closes them at the deadline. */
async function searchAndHandouts(at) {
  const find = async (words) => (await api("GET", `${at}/search?q=${encodeURIComponent(words)}`)).hits.map((h) => h.title);
  await until(async () => (await find("TEXT private")).length === 2, "an alarm reads the notes");
  assert.deepEqual(await find("text 1"), ["Note 1"]);

  const { token } = await api("POST", `${at}/invites`, { role: "guest" });
  const owner = cookie;
  cookie = "";
  await api("POST", `${at}/join`, { token, name: "Kid" });
  const kid = cookie;
  cookie = owner;
  const { members } = await api("GET", `${at}/members`);
  const memberIds = [members.find((m) => m.name === "Kid").id];
  const made = await api("POST", `${at}/handouts`, { title: "Homework", text: "{{name}}, prove it", memberIds });
  assert.equal(made.status, 201, made.error);
  const copy = async () => (await api("GET", `${at}/handouts`)).handouts[0].copies[0];
  const { roomId, state, openedAt } = await copy();
  assert.deepEqual([state, openedAt], ["ready", null]);

  const as = async (who, call) => {
    cookie = who;
    try {
      return await call();
    } finally {
      cookie = owner;
    }
  };
  const student = connect(roomId, { pass: (await as(kid, () => api("POST", `${at}/rooms/${roomId}/pass`))).pass });
  await student.synced;
  assert.equal(student.text.toString(), "Kid, prove it");
  student.text.insert(0, "QED ");
  await sleep(300);
  assert.equal((await api("PATCH", `${at}/handouts/${made.id}`, { dueAt: Date.now() + 1500 })).status, 200);
  student.provider.shouldConnect = false;
  await until(() => !student.provider.wsconnected, "the student is out at the deadline");
  assert.equal((await as(kid, () => api("POST", `${at}/rooms/${roomId}/pass`))).access, "view");
  student.provider.destroy();
}

async function run() {
  await start();
  const team = await api("POST", "teams", { name: "Lab", myName: "Ada" });
  const at = `teams/${team.id}`;
  const rooms = [];
  for (let i = 0; i < 3; i += 1) {
    const id = `smokedata${i}${Date.now().toString(16)}`;
    const { edit, owner } = await api("POST", `rooms/${id}/capabilities`, {});
    const person = connect(id, { edit });
    await person.synced;
    person.text.insert(0, `private text ${i}`);
    await sleep(300);
    assert.equal((await api("POST", `${at}/rooms`, { roomId: id, title: `Note ${i}`, edit, owner, linkPolicy: "edit" })).status, 201);
    rooms.push({ id, edit, person });
  }
  await api("POST", `${at}/export`);
  const page = await api("GET", `${at}/export/rooms`);
  assert.deepEqual(page.rooms.map((r) => r.text), [0, 1, 2].map((i) => `private text ${i}`), "text of every room");

  const [first] = rooms;
  const { pass } = await api("POST", `${at}/rooms/${first.id}/pass`);
  const member = connect(first.id, { pass });
  await member.synced;
  assert.equal((await api("POST", `${at}/rooms/${first.id}/trash`)).status, 200);
  await until(() => !member.provider.wsconnected && !first.person.provider.wsconnected, "everyone is out of a trashed room");
  const read = (headers) =>
    fetch(`${BASE}/api/rooms/${first.id}/snapshots`, { headers }).then((r) => r.status);
  assert.equal(await read({ "x-vimtex-pass": pass }), 401, "a pass from before stops");
  assert.equal(await read({ "x-vimtex-edit": first.edit }), 403, "and so does the link");
  assert.equal((await api("POST", `${at}/trash/${first.id}/restore`)).status, 200);
  assert.equal(await read({ "x-vimtex-edit": first.edit }), 200, "restored with its links");
  assert.equal((await api("GET", `${at}/export/rooms`)).rooms[0].text, "private text 0", "and its text");

  await api("POST", `${at}/rooms/${first.id}/trash`);
  assert.equal((await api("DELETE", `${at}/trash/${first.id}`)).status, 200);
  assert.equal(await read({ "x-vimtex-edit": first.edit }), 410, "gone, and the id can't be used again");
  await until(async () => (await api("GET", `${at}/usage`)).limits.find((l) => l.key === "storage").used > 0, "an alarm measures rooms");

  await searchAndHandouts(at);
  await drawings(at, rooms[1]);
  await outAndBack(at, rooms[2]);
  await expiry();

  assert.equal((await api("POST", `${at}/deletion`, { name: "Lab" })).status, 201);
  for (const { person } of [...rooms, { person: member }]) person.provider.destroy();
  await stop();
  // Seven days pass while the server is off.
  let moved = 0;
  for (const file of databases("TeamObject")) {
    const db = new DatabaseSync(file);
    if (db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'team_deletion'`).get()) {
      moved += Number(db.prepare(`UPDATE team_deletion SET due_at = 1`).run().changes);
    }
    db.close();
  }
  assert.equal(moved, 1);
  await start();
  await api("POST", `${at}/usage/measure`); // wakes the alarm
  await until(async () => (await api("GET", at)).status === 404, "the team is gone");
  await stop();

  const left = [...databases("RoomObject"), ...databases("TeamObject")].flatMap((file) => {
    const db = new DatabaseSync(file);
    const has = (name) => db.prepare(`SELECT 1 FROM sqlite_master WHERE name = ?`).get(name);
    const rows = ["yjs_state", "snapshots", "members", "audit", "rooms", "trash"].filter(
      (name) => has(name) && db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get().n > 0,
    );
    db.close();
    return rows;
  });
  assert.deepEqual(left, [], "no text, people or log is left in any database");
}

let failed = false;
try {
  await run();
  console.log("smoke:cf data passed");
} catch (error) {
  failed = true;
  console.error(error, log.slice(-3000));
}
await stop();
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
process.exit(failed ? 1 : 0);
