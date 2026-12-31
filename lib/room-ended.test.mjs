import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import * as Y from "yjs";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as sync from "y-protocols/sync";
import "../evals/alias.mjs";

/** What happens to an open tab when its room expires or gets a new password. */

const ROOM = "ended-room-1";
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, v),
  removeItem: (k) => store.delete(k),
};
globalThis.sessionStorage = globalThis.localStorage;
globalThis.window = Object.assign(new EventTarget(), {
  location: { href: "http://site.test/", host: "site.test", protocol: "http:" },
});
globalThis.document = Object.assign(new EventTarget(), { visibilityState: "visible" });

let sockets;
let room;
/** What the room answers: 200 lets people in. */
let status;
globalThis.fetch = async () =>
  Response.json(status === 200 ? { snapshots: [], readersFull: false } : { error: "no" }, { status });
globalThis.WebSocket = class {
  static OPEN = 1;
  OPEN = 1;
  readyState = 0;
  constructor(url) {
    this.url = String(url);
    sockets.push(this);
    setTimeout(() => {
      if (status !== 200) return this.end(1006);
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
const { loadUnsent } = await import("./unsent-edits.ts");

let open;
let locked;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what) {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await pause(10);
  }
  assert.fail(`never: ${what}`);
}
async function enter(link) {
  const ws = new WorkspaceController({
    roomId: ROOM,
    user: { name: "Ann", color: "#fff", colorLight: "#fff3" },
    onLocked: () => (locked += 1),
    ...link,
  });
  open.push(ws);
  await until(() => ws.provider.synced, "joined");
  return ws;
}

beforeEach(() => {
  store.clear();
  sockets = [];
  open = [];
  locked = 0;
  status = 200;
  room = new Y.Doc();
  room.getText("codemirror").insert(0, "a whole term of notes");
});
afterEach(() => {
  for (const ws of open) ws.destroy();
});

test("a room that expires leaves the whole note in the browser, however old the last edit", async () => {
  const ws = await enter({ editSecret: "key" });
  status = 410;
  sockets.at(-1).end(4003);
  const kept = loadUnsent(ROOM);
  assert.equal(kept?.text, "a whole term of notes");
  assert.equal(kept.sent, false, "so the page for expired rooms shows it");
  await until(() => ws.refused === "expired", "said that the room expired");
  const tries = sockets.length;
  await pause(500);
  assert.equal(sockets.length, tries, "nothing left to try");
  ws.ydoc.transact(() => ws.ytext.insert(0, "more "));
  await until(() => loadUnsent(ROOM)?.text === "more a whole term of notes", "still kept");
});

test("so does a tab that comes back after the room expired", async () => {
  const ws = await enter({ editSecret: "key" });
  status = 410;
  sockets.at(-1).end(1006);
  await until(() => ws.refused === "expired", "said that the room expired");
  assert.equal(loadUnsent(ROOM)?.text, "a whole term of notes");
});

test("a reader is told, and no copy is made", async () => {
  const ws = await enter({ viewToken: "look" });
  status = 410;
  sockets.at(-1).end(4003);
  await until(() => ws.refused === "expired", "said that the room expired");
  assert.equal(loadUnsent(ROOM), null);
});

test("a room that wants its password again asks for it", async () => {
  const ws = await enter({ editSecret: "key", authToken: "old" });
  status = 401;
  sockets.at(-1).end(4004);
  ws.ydoc.transact(() => ws.ytext.insert(0, "mine "));
  await until(() => locked === 1, "asked for the password");
  assert.equal(ws.refused, null);
  assert.equal(loadUnsent(ROOM)?.text, "mine a whole term of notes", "typing waits here");
  const tries = sockets.length;
  await pause(500);
  assert.equal(sockets.length, tries);
});

test("whoever set the password is not asked for it", async () => {
  const ws = await enter({ editSecret: "key", authToken: "old" });
  status = 401;
  sockets.at(-1).end(4004);
  await pause(300);
  // Saving the settings brings a new token, and with it a new connection.
  ws.destroy();
  await pause(1200);
  assert.equal(locked, 0);
});
