import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import * as Y from "yjs";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as sync from "y-protocols/sync";
import "../evals/alias.mjs";

/** How an open team room treats passes and the text kept in this browser. */

const ROOM = "team-room-1";
const KEY = `vimtex:unsent:${ROOM}`;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, v),
  removeItem: (k) => store.delete(k),
};
globalThis.sessionStorage = globalThis.localStorage;
const page = new EventTarget();
globalThis.window = Object.assign(page, { location: { href: "http://site.test/", host: "site.test", protocol: "http:" } });
globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible" });

let sockets;
let room;
let up;
globalThis.WebSocket = class {
  static OPEN = 1;
  OPEN = 1;
  readyState = 0;
  constructor(url) {
    this.url = String(url);
    sockets.push(this);
    setTimeout(() => {
      if (!up) return this.end(1006);
      this.readyState = 1;
      this.onopen?.({});
      const ask = encoding.createEncoder();
      encoding.writeVarUint(ask, 0);
      sync.writeSyncStep1(ask, room);
      this.onmessage?.({ data: encoding.toUint8Array(ask).buffer });
    });
  }
  send(data) {
    const from = decoding.createDecoder(new Uint8Array(data));
    if (decoding.readVarUint(from) !== 0) return;
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, 0);
    sync.readSyncMessage(from, reply, room, "browser");
    if (encoding.length(reply) > 1) {
      setTimeout(() => this.onmessage?.({ data: encoding.toUint8Array(reply).buffer }));
    }
  }
  end(code) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code });
  }
  close() {
    this.end(1000);
  }
};

const { WorkspaceController } = await import("./workspace-controller.ts");
const { TeamRoomPass } = await import("./team/room-pass.ts");
const { loadUnsent } = await import("./unsent-edits.ts");

let answer;
let asked;
let open;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what) {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await pause(10);
  }
  assert.fail(`never: ${what}`);
}
const refuseWith = (status) => () => {
  throw Object.assign(new Error("no"), { status });
};
const allow = (access) => () => ({ pass: `pass-${asked}`, access });

async function enter(options = {}) {
  const pass = new TeamRoomPass("team", ROOM, async () => {
    asked += 1;
    return answer();
  });
  await pass.get();
  const ws = new WorkspaceController({
    roomId: ROOM,
    user: { name: "Ann", color: "#fff", colorLight: "#fff3" },
    pass,
    ...options,
  });
  open.push(ws);
  return ws;
}
const type = (ws, text) => ws.ydoc.transact(() => ws.ytext.insert(0, text));
const live = () => sockets.at(-1);
const text = () => room.getText("codemirror").toString();

beforeEach(() => {
  store.clear();
  sockets = [];
  open = [];
  asked = 0;
  up = true;
  room = new Y.Doc();
  room.getText("codemirror").insert(0, "shared");
  answer = allow("edit");
});
afterEach(() => {
  for (const ws of open) ws.destroy();
});

/** In the room, then cut off from the team with text the room doesn't have. */
async function cutOff() {
  const ws = await enter();
  await until(() => ws.provider.synced, "joined");
  answer = refuseWith(503);
  live().end(4001);
  type(ws, "alone ");
  await until(() => store.has(KEY), "kept a copy");
  return ws;
}

test("every connection carries a new pass", async () => {
  const ws = await enter();
  await until(() => ws.provider.synced, "joined");
  live().end(1006);
  await until(() => sockets.length === 2 && ws.provider.synced, "joined again");
  page.dispatchEvent(new Event("online"));
  assert.equal(sockets.length, 2, "nothing to do while connected");
  up = false;
  live().end(1006);
  await until(() => sockets.length === 4, "tried again");
  up = true;
  page.dispatchEvent(new Event("online"));
  await until(() => ws.provider.synced, "back");
  const urls = sockets.map((s) => s.url);
  assert.equal(new Set(urls).size, urls.length, urls.join(" "));
});

test("when the team can't be reached this shows, and coming online tries at once", async () => {
  const ws = await enter();
  await until(() => ws.provider.synced, "joined");
  answer = refuseWith(503);
  live().end(1006);
  await until(() => asked >= 5, "kept trying");
  assert.equal(ws.getCollabStatus(), "disconnected");
  answer = allow("edit");
  page.dispatchEvent(new Event("online"));
  await pause(80);
  assert.equal(ws.provider.synced, true);
});

test("removed: the copy is deleted, and typing or leaving makes no new one", async () => {
  const ws = await cutOff();
  answer = refuseWith(403);
  await until(() => ws.refused === "no-access", "refused");
  assert.equal(store.has(KEY), false);
  type(ws, "more ");
  await pause(500);
  page.dispatchEvent(new Event("pagehide"));
  const tries = asked;
  page.dispatchEvent(new Event("online"));
  await pause(300);
  assert.equal(asked, tries, "it stops asking");
  ws.destroy();
  open.length = 0;
  assert.equal(store.has(KEY), false);
  assert.equal(text(), "shared");
});

test("signed out: the copy stays, and is sent after signing in", async () => {
  const ws = await cutOff();
  answer = refuseWith(401);
  await until(() => ws.refused === "signed-out", "refused");
  type(ws, "still ");
  ws.destroy();
  open.length = 0;
  assert.match(loadUnsent(ROOM).text, /still alone/);
  assert.equal(text(), "shared");
  answer = allow("edit");
  await enter();
  await until(() => text() === "still alone shared", "sent");
});

test("only reading now: kept text is never sent", async () => {
  const ws = await cutOff();
  answer = allow("view");
  await until(() => ws.refused === "read-only", "refused");
  assert.match(ws.getText(), /alone/);
  ws.destroy();
  open.length = 0;
  const reader = await enter();
  await until(() => reader.provider.synced, "joined to read");
  await pause(50);
  assert.equal(reader.getText(), "shared");
  assert.equal(text(), "shared");
});

test("a role change after sent typing goes straight to reading", async () => {
  let changed = 0;
  const ws = await enter({ onAccessChange: () => (changed += 1) });
  await until(() => ws.provider.synced, "joined");
  type(ws, "sent ");
  await until(() => text() === "sent shared", "sent");
  await pause(2100);
  answer = allow("view");
  live().end(4001);
  await until(() => changed === 1, "asked to start over");
  assert.equal(ws.refused, null);
});

const MEMBER = JSON.stringify([{ id: "team", name: "Lab" }]);

for (const [name, teamId, kept, teams] of [
  ["a stopped team link", "team", false],
  ["a member's old link to a room that moved to their team", "team", true, MEMBER],
  ["an old link to a room in a team this browser is not in", "other", false, MEMBER],
  ["a link to a room that is gone", null, true],
]) {
  test(`${name} is refused while away, copy ${kept ? "kept" : "deleted"}`, async (t) => {
    if (teams) store.set("vimtex:teams", teams);
    t.mock.method(globalThis, "fetch", async (url) =>
      String(url).endsWith("/meta")
        ? Response.json({ roomId: ROOM, teamId })
        : Response.json({ error: "no" }, { status: 403 }),
    );
    const ws = await enter({ pass: null, editSecret: "old" });
    await until(() => ws.provider.synced, "joined");
    up = false;
    live().end(1006);
    type(ws, "alone ");
    await until(() => ws.refused === "link", "refused");
    await pause(500);
    assert.equal(store.has(KEY), kept);
    const tries = sockets.length;
    await pause(600);
    assert.equal(sockets.length, tries, "it stops trying");
    ws.reconnect();
    await until(() => ws.refused === "link", "refused again after Try again");
  });
}

test("a link stopped while the room is open deletes the copy", async () => {
  const ws = await enter({ pass: null, editSecret: "old" });
  await until(() => ws.provider.synced, "joined");
  type(ws, "just now ");
  live().end(4001);
  assert.equal(ws.refused, "link");
  type(ws, "more ");
  await pause(500);
  assert.equal(store.has(KEY), false);
  assert.equal(sockets.length, 1);
});

test("a member's last words are kept when the room moves to a team while open", async () => {
  store.set("vimtex:teams", MEMBER);
  const ws = await enter({ pass: null, editSecret: "old" });
  await until(() => ws.provider.synced, "joined");
  type(ws, "just now ");
  live().end(4001);
  assert.equal(ws.refused, "link");
  assert.equal(loadUnsent(ROOM)?.text, "just now shared");
});

test("typing the room never answered is kept when the page goes away", async () => {
  const ws = await enter();
  await until(() => ws.provider.synced, "joined");
  // The network is gone, but the browser has not noticed yet.
  live().send = () => {};
  await pause(5);
  type(ws, "last words ");
  page.dispatchEvent(new Event("pagehide"));
  assert.equal(text(), "shared");
  assert.equal(loadUnsent(ROOM)?.text, "last words shared");

  const again = await enter();
  await until(() => again.provider.synced, "joined again");
  await until(() => text() === "last words shared", "sent");
});

test("typing the room has answered leaves no copy behind", async () => {
  const ws = await enter();
  await until(() => ws.provider.synced, "joined");
  type(ws, "sent ");
  await pause(5);
  ws.provider.wsLastMessageReceived = Date.now();
  page.dispatchEvent(new Event("pagehide"));
  assert.equal(store.has(KEY), false);
});

test("importing a file can be undone, apart from the typing before it", async () => {
  const ws = await enter();
  await until(() => ws.provider.synced, "joined");
  ws.ydoc.transact(() => ws.ytext.insert(6, " note"), null);
  ws.importText("from a file");
  assert.equal(ws.getText(), "from a file");
  ws.undoManager.undo();
  assert.equal(ws.getText(), "shared note");
});

test("the people list is sent when it changes, not on every caret move", async () => {
  const ws = await enter();
  const lists = [];
  ws.setCallbacks({ onPeersChange: (list) => lists.push(list.map((p) => p.name)) });
  await until(() => ws.provider.synced, "joined");
  await pause(200);
  const before = lists.length;
  assert.deepEqual(lists.at(-1), ["Ann"]);
  for (let at = 0; at < 3; at += 1) {
    ws.provider.awareness.setLocalStateField("cursor", { at });
    await pause(150);
  }
  assert.equal(lists.length, before);
  ws.setUser({ name: "Ann B", color: "#fff", colorLight: "#fff3" });
  await until(() => lists.at(-1)[0] === "Ann B", "the new name");
});
