/** The Node server with notes kept on disk: nothing may touch a room before its text is in. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-load-"));
process.env.YPERSISTENCE = path.join(dir, "notes");
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
const require = createRequire(import.meta.url);
const Y = require("yjs");
const sync = require("y-protocols/dist/sync.cjs");
const encoding = require("lib0/dist/encoding.cjs");
const decoding = require("lib0/dist/decoding.cjs");
const { docs, loadYDoc, setupWSConnection, getPersistence } = require("../scripts/y-ws/utils.js");
const { restoreLiveCodemirror } = require("../scripts/y-ws/room-snapshots.js");

test.after(async () => {
  await getPersistence().provider.destroy();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A room whose text is only on disk. */
async function savedRoom(id, text) {
  const doc = new Y.Doc();
  doc.getText("codemirror").insert(0, text);
  await getPersistence().provider.storeUpdate(id, Y.encodeStateAsUpdate(doc));
}

/** A browser that joins, and says what it held when it was first told it is up to date. */
function join(id) {
  const doc = new Y.Doc();
  const conn = Object.assign(new EventEmitter(), { readyState: 1, ping() {} });
  const ask = encoding.createEncoder();
  encoding.writeVarUint(ask, 0);
  sync.writeSyncStep1(ask, doc);
  const first = new Promise((resolve) => {
    conn.send = (data) => {
      const from = decoding.createDecoder(data);
      if (decoding.readVarUint(from) !== 0) return;
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, 0);
      const type = sync.readSyncMessage(from, reply, doc, "server");
      if (type === sync.messageYjsSyncStep2) resolve(doc.getText("codemirror").toString());
    };
  });
  conn.close = () => {
    if (conn.readyState === 3) return;
    conn.readyState = 3;
    conn.emit("close");
  };
  setupWSConnection(conn, { url: `/${id}` });
  conn.emit("message", encoding.toUint8Array(ask));
  return { conn, first };
}

test("the first person in a saved room is never told it is empty", async () => {
  await savedRoom("saved1", "saved text");
  const { conn, first } = join("saved1");
  assert.equal(await first, "saved text");
  conn.close();
});

test("restoring a version of a room nobody has open replaces its text", async () => {
  await savedRoom("saved2", "newer text");
  assert.equal(docs.has("saved2"), false);
  await loadYDoc("saved2");
  assert.equal(restoreLiveCodemirror("saved2", "old version"), "old version");
  const disk = await getPersistence().provider.getYDoc("saved2");
  assert.equal(disk.getText("codemirror").toString(), "old version");
});

test("typing sent just before leaving a room that is still loading is saved", async () => {
  await savedRoom("saved3", "text");
  const { conn } = join("saved3");
  const typed = new Y.Doc();
  typed.getText("codemirror").insert(0, "typed ");
  const message = encoding.createEncoder();
  encoding.writeVarUint(message, 0);
  sync.writeUpdate(message, Y.encodeStateAsUpdate(typed));
  conn.emit("message", encoding.toUint8Array(message));
  conn.close();
  await new Promise((r) => setTimeout(r, 200));
  const disk = await getPersistence().provider.getYDoc("saved3");
  assert.match(disk.getText("codemirror").toString(), /typed /);
});
