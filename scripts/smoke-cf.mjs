// Runs the collab Worker locally under its production config and exercises real
// rooms over HTTP and WebSockets. Nothing here touches a Cloudflare account.
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import * as syncProtocol from "y-protocols/sync";
import { WebsocketProvider } from "y-websocket";
import { smokeConnect } from "./smoke-connect.mjs";
import { MAX_READERS } from "../workers/collab/src/constants.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-smoke-"));
const APP_ORIGIN = "https://vimtex.example";
const CONFIGURED_PORT = Number(process.env.SMOKE_PORT ?? 8797);
const UNCONFIGURED_PORT = CONFIGURED_PORT + 1;
const SECRETS = "ROOM_SECRET=smoke-room-secret\nAI_ADMISSION_SECRET=smoke-admit\n";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const procs = [];

function startWorker(port, label, vars) {
  const envFile = path.join(tmp, `${label}.env`);
  fs.writeFileSync(envFile, vars);
  const proc = spawn(
    process.execPath,
    [
      "node_modules/wrangler/bin/wrangler.js",
      "dev",
      "-c",
      "workers/collab/wrangler.jsonc",
      "--env",
      "production",
      "--env-file",
      envFile,
      "--port",
      String(port),
      "--inspector-port",
      String(port + 1000),
      "--persist-to",
      path.join(tmp, label),
    ],
    {
      cwd: root,
      stdio: "pipe",
      detached: process.platform !== "win32",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
  );
  const entry = { proc, label, log: "" };
  proc.stdout.on("data", (d) => (entry.log += d));
  proc.stderr.on("data", (d) => (entry.log += d));
  procs.push(entry);
}

function stopWorkers() {
  for (const { proc } of procs) {
    try {
      if (process.platform === "win32") {
        execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: "ignore" });
      } else {
        process.kill(-proc.pid, "SIGKILL");
      }
    } catch {
      // already gone
    }
  }
}

async function health(port) {
  for (let i = 0; i < 120; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      return await res.json();
    } catch {
      await sleep(1000);
    }
  }
  throw new Error(`Worker on ${port} never became ready`);
}

async function mint(port, room) {
  const res = await fetch(`http://127.0.0.1:${port}/api/rooms/${room}/capabilities`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ includeViewToken: true }),
  });
  assert.equal(res.status, 200, "new room capabilities");
  return res.json();
}

function connect(room, params) {
  class BrowserSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols, { origin: APP_ORIGIN });
    }
  }
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(`ws://127.0.0.1:${CONFIGURED_PORT}`, room, doc, {
    params,
    WebSocketPolyfill: BrowserSocket,
    disableBc: true,
  });
  const statuses = [];
  provider.on("status", ({ status }) => statuses.push(status));
  return {
    provider,
    statuses,
    text: doc.getText("codemirror"),
    synced: () =>
      new Promise((resolve, reject) => {
        if (provider.synced) return resolve();
        const timer = setTimeout(() => reject(new Error("sync timed out")), 15000);
        provider.once("sync", () => {
          clearTimeout(timer);
          resolve();
        });
      }),
    close: () => {
      provider.destroy();
      doc.destroy();
    },
  };
}

function upgrade(port, room, params, origin) {
  return new Promise((resolve) => {
    const query = new URLSearchParams(params).toString();
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/${room}${query ? `?${query}` : ""}`,
      origin ? { origin } : {},
    );
    ws.on("open", () => {
      ws.close();
      resolve(101);
    });
    ws.on("unexpected-response", (_req, res) => {
      res.destroy();
      resolve(res.statusCode);
    });
    ws.on("error", () => resolve("error"));
  });
}

async function waitFor(read, expected, label) {
  for (let i = 0; i < 50 && read() !== expected; i += 1) await sleep(100);
  assert.equal(read(), expected, label);
}

async function run() {
  // With the slash the address bar adds: people paste it like that.
  startWorker(CONFIGURED_PORT, "configured", `${SECRETS}ALLOWED_ORIGINS=${APP_ORIGIN}/\nTEAM_WEBHOOKS_ALLOW_LOCAL=1\n`);
  startWorker(UNCONFIGURED_PORT, "unconfigured", SECRETS);

  const configured = await health(CONFIGURED_PORT);
  assert.equal(configured.originsConfigured, true);
  assert.equal(configured.version, "production");
  assert.equal((await health(UNCONFIGURED_PORT)).originsConfigured, false);

  const room = `smoke${Date.now().toString(16)}`;
  const { edit, owner, viewToken } = await mint(CONFIGURED_PORT, room);
  assert.ok(edit && viewToken, "edit and view capabilities");
  const api = `http://127.0.0.1:${CONFIGURED_PORT}/api/rooms/${room}`;
  const editHeaders = {
    "content-type": "application/json",
    "x-vimtex-edit": edit,
    "x-vimtex-owner": owner,
  };

  const meta = await (await fetch(`${api}/meta`, { headers: editHeaders })).json();
  assert.equal(Math.round((meta.expiresAt - Date.now()) / 86_400_000), 30, "30-day room lifetime");

  const patchMeta = (body) =>
    fetch(`${api}/meta`, { method: "PATCH", headers: editHeaders, body: JSON.stringify(body) });
  assert.equal((await patchMeta({ expiresAt: null })).status, 400, "no never-expiring rooms");
  assert.equal(
    (await patchMeta({ expiresAt: Date.now() + 400 * 86_400_000 })).status,
    400,
    "no expiry past 30 days",
  );
  assert.equal((await patchMeta({ ttl: "7d" })).status, 200, "ttl presets still work");
  assert.equal((await patchMeta({ ttl: "30d" })).status, 200, "back to 30 days");

  const a = connect(room, { edit });
  const b = connect(room, { edit });
  await Promise.all([a.synced(), b.synced()]);
  a.text.insert(0, "hello from A");
  await waitFor(() => b.text.toString(), "hello from A", "editors sync");

  // One person leaving must not clear anyone else's presence.
  const c = connect(room, { edit });
  await c.synced();
  for (const [client, name] of [[a, "A"], [b, "B"], [c, "C"]]) {
    client.provider.awareness.setLocalStateField("user", { name });
  }
  const namesSeenByB = () =>
    [...b.provider.awareness.getStates().values()]
      .map((state) => state.user?.name)
      .filter(Boolean)
      .sort()
      .join();
  await waitFor(namesSeenByB, "A,B,C", "everyone is visible");
  c.close();
  await waitFor(namesSeenByB, "A,B", "only the person who left disappears");
  await sleep(500);
  assert.equal(namesSeenByB(), "A,B", "remaining presence is stable");

  // Holding a key in Vim: ~30 cursor and ~30 text updates a second.
  const before = a.statuses.length;
  for (let i = 0; i < 60; i += 1) {
    a.provider.awareness.setLocalStateField("cursor", i);
    a.text.insert(a.text.length, " ");
    a.text.delete(a.text.length - 1, 1);
    await sleep(15);
  }
  await sleep(500);
  assert.deepEqual(a.statuses.slice(before), [], "fast typing is not rate limited");

  const viewer = connect(room, { view: viewToken });
  await viewer.synced();
  await waitFor(() => viewer.text.toString(), "hello from A", "viewer reads");
  viewer.text.insert(0, "HACK ");
  await sleep(1000);
  assert.equal(a.text.toString(), "hello from A", "viewer writes are dropped");
  viewer.close();

  // An audience fills its own places and never an editor's.
  await waitFor(() => viewer.provider.wsconnected, false, "viewer left");
  const readersFull = async () =>
    (await (await fetch(`${api}/snapshots`, { headers: { "x-vimtex-view": viewToken } })).json())
      .readersFull;
  assert.equal(await readersFull(), false, "reader places are free");
  const readers = [];
  for (let i = 0; i < MAX_READERS; i += 1) {
    const ws = new WebSocket(`ws://127.0.0.1:${CONFIGURED_PORT}/${room}?view=${viewToken}`, {
      origin: APP_ORIGIN,
    });
    await once(ws, "open");
    readers.push(ws);
  }
  assert.equal(await readersFull(), true, "reader places are taken");
  assert.equal(await upgrade(CONFIGURED_PORT, room, { view: viewToken }, APP_ORIGIN), 503, "one reader too many");
  assert.equal(
    await upgrade(CONFIGURED_PORT, room, { view: viewToken, edit: "nope" }, APP_ORIGIN),
    503,
    "claiming edit does not take an editor place",
  );
  assert.equal(await upgrade(CONFIGURED_PORT, room, { edit }, APP_ORIGIN), 101, "an editor still gets in");
  assert.equal(await readersFull(), true, "an editor leaving frees no reader place");
  readers.pop().close();
  await sleep(500);
  assert.equal(await upgrade(CONFIGURED_PORT, room, { view: viewToken }, APP_ORIGIN), 101, "a freed reader place");
  for (const ws of readers) ws.close();

  assert.equal(await upgrade(CONFIGURED_PORT, room, {}, APP_ORIGIN), 401, "no credentials");
  const unclaimed = `open${Date.now().toString(16)}`;
  assert.equal(await upgrade(CONFIGURED_PORT, unclaimed, {}, APP_ORIGIN), 401, "unclaimed rooms are closed");
  assert.equal(await upgrade(CONFIGURED_PORT, room, { edit: "nope" }, APP_ORIGIN), 401, "wrong edit");
  assert.equal(await upgrade(CONFIGURED_PORT, room, { edit }, "https://evil.example"), 403, "bad origin");

  const noEdit = await fetch(`${api}/snapshots`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(noEdit.status, 403, "snapshot needs edit");
  const created = await fetch(`${api}/snapshots`, {
    method: "POST",
    headers: editHeaders,
    body: JSON.stringify({ label: "smoke", kind: "named" }),
  });
  const createdBody = await created.text();
  assert.equal(created.status, 201, `snapshot create: ${createdBody}`);
  const { snapshot } = JSON.parse(createdBody);

  const forked = await fetch(`${api}/snapshots/${snapshot.id}/fork`, {
    method: "POST",
    headers: editHeaders,
    body: "{}",
  });
  assert.equal(forked.status, 201, "snapshot fork");
  const fork = await forked.json();

  a.close();
  b.close();
  await sleep(4000);
  const returning = connect(room, { edit });
  await returning.synced();
  await waitFor(() => returning.text.toString(), "hello from A", "content survives everyone leaving");
  // y-websocket drops a socket that hears nothing for 30s; someone alone must stay connected.
  const aloneFrom = returning.statuses.length;
  await sleep(35_000);
  assert.deepEqual(returning.statuses.slice(aloneFrom), [], "a lone editor stays connected");
  returning.close();

  const forkClient = connect(fork.roomId, { edit: fork.edit });
  await forkClient.synced();
  await waitFor(() => forkClient.text.toString(), "hello from A", "fork is seeded");
  forkClient.close();

  const blocked = `blocked${Date.now().toString(16)}`;
  const capability = await mint(UNCONFIGURED_PORT, blocked);
  assert.equal(
    await upgrade(UNCONFIGURED_PORT, blocked, { edit: capability.edit }, APP_ORIGIN),
    403,
    "browsers are refused until ALLOWED_ORIGINS is set",
  );
}

/** A room inside a team: passes instead of links, ended when someone is removed. */
async function runTeam() {
  while (procs.length === 0) await sleep(50);
  await health(CONFIGURED_PORT);
  const api = async (cookie, method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${CONFIGURED_PORT}/api/teams${url}`, {
      method,
      headers: { "x-vimtex-team": "1", origin: APP_ORIGIN, ...(cookie ? { cookie } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const set = res.headers.get("set-cookie");
    return { status: res.status, cookie: set?.split(";")[0], ...(await res.json()) };
  };
  assert.equal((await api(null, "GET", `/t${"0".repeat(20)}`)).status, 404, "a made-up team is not made");
  const team = await api(null, "POST", "", { name: "Lab", myName: "Ada" });
  assert.equal(team.status, 201, "a team is created");
  const ada = (method, url, body) => api(team.cookie, method, `/${team.id}${url}`, body);
  const invite = await ada("POST", "/invites", { role: "member" });
  const bo = await api(null, "POST", `/${team.id}/join`, { token: invite.token, name: "Bo" });
  assert.equal(bo.status, 201, "an invite lets someone join");

  const room = `team${Date.now().toString(16)}`;
  const { edit, owner } = await mint(CONFIGURED_PORT, room);
  const byLink = await ada("POST", "/rooms", { roomId: room, edit, title: "Proof" });
  assert.equal(byLink.status, 403, "an edit link alone can't move a room into a team");
  const added = await ada("POST", "/rooms", { roomId: room, edit, owner, title: "Proof" });
  assert.equal(added.status, 201, "a room moves into the team");
  assert.notEqual(await upgrade(CONFIGURED_PORT, room, { edit }, APP_ORIGIN), 101, "its old link stops");

  const pass = async (cookie) => (await api(cookie, "POST", `/${team.id}/rooms/${room}/pass`)).pass;
  const a = connect(room, { pass: await pass(team.cookie) });
  const b = connect(room, { pass: await pass(bo.cookie) });
  await Promise.all([a.synced(), b.synced()]);
  a.text.insert(0, "team note");
  await waitFor(() => b.text.toString(), "team note", "members edit together");

  // A program that never answers the close frame, so its socket stays open.
  const stubborn = new WebSocket(
    `ws://127.0.0.1:${CONFIGURED_PORT}/${room}?pass=${encodeURIComponent(await pass(bo.cookie))}`,
    { origin: APP_ORIGIN },
  );
  await once(stubborn, "open");
  stubborn._receiver.removeAllListeners("conclude");

  const expire = await fetch(`http://127.0.0.1:${CONFIGURED_PORT}/api/rooms/${room}/meta`, {
    method: "PATCH",
    headers: { "x-vimtex-pass": await pass(bo.cookie), origin: APP_ORIGIN },
    body: JSON.stringify({ expiresAt: Date.now() + 1000 }),
  });
  assert.equal(expire.status, 403, "someone who may edit can't let a team's room expire");

  assert.equal((await ada("DELETE", `/members/${bo.member.id}`)).status, 200);
  await waitFor(() => b.provider.wsconnected, false, "a removed member is disconnected");
  await sleep(2500);
  assert.equal(b.provider.wsconnected, false, "and their pass no longer lets them in");
  assert.equal(a.provider.wsconnected, true, "others stay");
  const late = new Y.Doc();
  late.getText("codemirror").insert(0, "too late ");
  const update = encoding.createEncoder();
  encoding.writeVarUint(update, 0);
  syncProtocol.writeUpdate(update, Y.encodeStateAsUpdate(late));
  stubborn.send(encoding.toUint8Array(update));
  await sleep(500);
  assert.equal(a.text.toString(), "team note", "nothing they still send counts");
  stubborn.terminate();
  a.close();
  b.close();
}

async function runConnect() {
  while (procs.length === 0) await sleep(50);
  await health(CONFIGURED_PORT);
  await smokeConnect(`http://127.0.0.1:${CONFIGURED_PORT}`);
}

let exitCode = 0;
try {
  await Promise.all([run(), runTeam(), runConnect()]);
  console.log("smoke:cf passed");
} catch (error) {
  exitCode = 1;
  console.error(error);
  for (const { label, log } of procs) console.error(`--- ${label}\n${log.slice(-2000)}`);
} finally {
  stopWorkers();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  process.exit(exitCode);
}
