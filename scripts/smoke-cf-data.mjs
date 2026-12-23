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
  const done = new Promise((resolve) => worker.once("exit", resolve));
  process.kill(-worker.pid, "SIGTERM");
  await Promise.race([done, sleep(5000)]);
  try {
    process.kill(-worker.pid, "SIGKILL");
  } catch {
    // already gone
  }
}

let cookie = "";
async function api(method, url, body) {
  const res = await fetch(`${BASE}/api/${url}`, {
    method,
    headers: { "x-vimtex-team": "1", origin: ORIGIN, "content-type": "application/json", cookie },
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
  return { provider, text: doc.getText("codemirror"), synced: new Promise((r) => provider.once("sync", r)) };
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

async function run() {
  await start();
  const team = await api("POST", "teams", { name: "Lab", myName: "Ada" });
  const at = `teams/${team.id}`;
  const rooms = [];
  for (let i = 0; i < 3; i += 1) {
    const id = `smokedata${i}${Date.now().toString(16)}`;
    const { edit } = await api("POST", `rooms/${id}/capabilities`, {});
    const person = connect(id, { edit });
    await person.synced;
    person.text.insert(0, `private text ${i}`);
    await sleep(300);
    assert.equal((await api("POST", `${at}/rooms`, { roomId: id, title: `Note ${i}`, edit, linkPolicy: "edit" })).status, 201);
    rooms.push({ id, edit, person });
  }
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
