/** Who may see and change drawings in a team room, by every way in on the Node server. */
import "../../../evals/alias.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire, registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as sync from "y-protocols/sync";

// Plain Node wants the file's full name, which Next.js itself does not need.
registerHooks({
  resolve: (name, context, next) => next(name === "next/server" ? "next/server.js" : name, context),
});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-sketch-team-"));
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
process.env.TEAM_CREATE_PER_MINUTE = "1000";
const require = createRequire(import.meta.url);
const Y = require("yjs");
const { teamRequest } = await import("./node.ts");
const { upsertRoomMeta, readRoomMeta } = require("../../../scripts/y-ws/room-meta.js");
const { createSnapshot, seedLiveYDoc, listSnapshots } = require("../../../scripts/y-ws/room-snapshots.js");
const { getYDoc, setupWSConnection } = require("../../../scripts/y-ws/utils.js");
const { createEditSecret, createViewToken } = require("../../../scripts/y-ws/room-auth.js");
const routes = "../../../app/api/rooms/[roomId]/snapshots";
const all = await import(`${routes}/route.ts`);
const one = await import(`${routes}/[snapId]/route.ts`);
const fork = await import(`${routes}/[snapId]/fork/route.ts`);
const diff = await import(`${routes}/[snapId]/diff/route.ts`);
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const ROOM = "drawn1";
const A = { c: 1, p: [10, 10, 200, 100] };
const B = { c: 2, p: [5, 5, 50, 50] };
const drawings = () => getYDoc(ROOM).getMap("sketches").toJSON();

function browser() {
  let cookie = "";
  return async (method, url, body) => {
    const res = await teamRequest(
      new Request(`http://app.test/api/teams${url}`, {
        method,
        headers: { "x-vimtex-team": "1", ...(cookie ? { cookie } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      url.split("/").filter(Boolean),
    );
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return { status: res.status, ...(await res.json()) };
  };
}

/** Every request about versions, with the status each one gets. */
async function tryAll(headers, snapId) {
  const params = Promise.resolve({ roomId: ROOM, snapId });
  const ask = async (run, method, body, query = "") => {
    const res = await run(
      new Request(`http://app.test/x${query}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }),
      { params },
    );
    return res.status;
  };
  return {
    list: await ask(all.GET, "GET"),
    read: await ask(one.GET, "GET"),
    diff: await ask(diff.POST, "POST", { liveText: "" }),
    save: await ask(all.POST, "POST", { text: "[sketch:ab12]", label: "mine" }),
    fork: await ask(fork.POST, "POST", {}),
    restore: await ask(one.POST, "POST", {}),
    rename: await ask(one.PATCH, "PATCH", { label: "x" }),
  };
}
const refused = (status) => ({
  list: status, read: status, diff: status, save: status, fork: status, restore: status, rename: status,
});

function join(query) {
  const conn = Object.assign(new EventEmitter(), {
    readyState: 1,
    closed: null,
    got: new Y.Doc(),
    ping() {},
    close(code) {
      this.closed ??= code ?? 1005;
    },
    send(data, _options, done) {
      const from = decoding.createDecoder(new Uint8Array(data));
      if (decoding.readVarUint(from) === 0) {
        sync.readSyncMessage(from, encoding.createEncoder(), this.got, "server");
      }
      done?.();
    },
  });
  setupWSConnection(conn, { url: `/${ROOM}?${query}` });
  const say = (write) => {
    const out = encoding.createEncoder();
    encoding.writeVarUint(out, 0);
    write(out);
    conn.emit("message", encoding.toUint8Array(out));
  };
  conn.ask = () => say((out) => sync.writeSyncStep1(out, conn.got));
  /** Draws, as an update and as the answer to the server's own question. */
  conn.draw = (key, stroke) => {
    const mine = new Y.Doc();
    mine.getMap("sketches").set(key, stroke);
    say((out) => sync.writeUpdate(out, Y.encodeStateAsUpdate(mine)));
    say((out) => sync.writeSyncStep2(out, mine));
  };
  return conn;
}

test("view-only and removed members can't change drawings, and removed ones can't read them", async () => {
  const ada = browser();
  const team = await ada("POST", "", { name: "Lab", myName: "Ada" });
  const at = (url) => `/${team.id}${url}`;
  const edit = createEditSecret();
  upsertRoomMeta(ROOM, { editSecret: edit });
  const doc = new Y.Doc();
  doc.getText("codemirror").insert(0, "x\n[sketch:ab12]\n");
  doc.getMap("sketches").set("ab12/a", A);
  const update = Y.encodeStateAsUpdate(doc);
  seedLiveYDoc(ROOM, update);
  const { id: snapId } = createSnapshot(ROOM, update, "First");
  await ada("POST", at("/rooms"), { roomId: ROOM, edit, title: "Drawn" });
  await ada("PATCH", at(`/rooms/${ROOM}`), { defaultAccess: "view" });
  const { token } = await ada("POST", at("/invites"), { role: "member" });
  const bo = browser();
  const joined = await bo("POST", at("/join"), { token, name: "Bo" });
  assert.ok(joined.status < 300, joined.error);
  const { pass, access } = await bo("POST", at(`/rooms/${ROOM}/pass`));
  assert.equal(access, "view");

  const view = createViewToken(ROOM, undefined, readRoomMeta(ROOM).linkEpoch);
  for (const old of [{ "x-vimtex-edit": edit }, { "x-vimtex-view": view }, {}]) {
    assert.deepEqual(await tryAll(old, snapId), refused(403), "links from before the move");
  }

  const mayRead = { list: 200, read: 200, diff: 200, save: 403, fork: 403, restore: 403, rename: 403 };
  assert.deepEqual(await tryAll({ "x-vimtex-pass": pass }, snapId), mayRead);
  const socket = join(`pass=${pass}`);
  socket.ask();
  assert.deepEqual(socket.got.getMap("sketches").toJSON(), { "ab12/a": A });
  socket.draw("ab12/b", B);
  assert.deepEqual(drawings(), { "ab12/a": A });

  const { members } = await ada("GET", at("/members"));
  const him = members.find((m) => m.name === "Bo").id;
  const removed = await ada("DELETE", at(`/members/${him}`));
  assert.ok(removed.status < 300, removed.error);
  assert.equal(socket.closed, 4001);
  // The socket is still closing: what it is sent and what it sends must not count.
  socket.draw("ab12/c", B);
  const before = socket.got.store.clients.size;
  getYDoc(ROOM).getMap("sketches").set("ab12/later", B);
  socket.got = new Y.Doc();
  socket.ask();
  assert.equal(socket.got.store.clients.size, 0, `had ${before}`);
  assert.deepEqual(Object.keys(drawings()).sort(), ["ab12/a", "ab12/later"]);

  assert.deepEqual(await tryAll({ "x-vimtex-pass": pass }, snapId), refused(401));
  for (const query of [`pass=${pass}`, `edit=${edit}`, `view=${view}`, ""]) {
    const again = join(query);
    again.ask();
    again.draw("ab12/d", B);
    assert.notEqual(again.closed, null, query);
    assert.equal(again.got.store.clients.size, 0, query);
  }
  assert.deepEqual(Object.keys(drawings()).sort(), ["ab12/a", "ab12/later"]);
  assert.equal(listSnapshots(ROOM).length, 1);
});
