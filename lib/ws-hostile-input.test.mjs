import assert from "node:assert/strict";
import fs from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { handleTeamRequest } from "./team/server/service.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-hostile-"));
process.env.ROOM_DATA_DIR = path.join(dir, "rooms");
const require = createRequire(import.meta.url);
const { setupWSConnection } = require("../scripts/y-ws/utils.js");
const meta = require("../scripts/y-ws/room-meta.js");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a broken frame closes that socket and nothing else", async () => {
  const server = createServer();
  const wss = new WebSocketServer({ server });
  let unhandled = null;
  const closed = new Promise((resolve) => {
    wss.on("connection", (conn, req) => {
      const emit = conn.emit.bind(conn);
      conn.emit = (name, ...args) => {
        if (name === "error" && conn.listenerCount("error") === 0) {
          unhandled = args[0];
          return false;
        }
        return emit(name, ...args);
      };
      conn.on("close", resolve);
      setupWSConnection(conn, req);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const socket = net.connect(server.address().port, "127.0.0.1");
  socket.on("error", () => {});
  socket.write(
    "GET /brokenframe HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
  );
  // Reserved bits set, and not masked.
  socket.once("data", () => socket.end(Buffer.from([0xff, 0x01, 0x00])));
  await closed;
  wss.close();
  server.close();
  assert.equal(unhandled, null);
});

test("a write that fails half way leaves the room's old settings", () => {
  meta.upsertRoomMeta("halfway1", { editSecret: "s", teamId: "t1", linkPolicy: "off" });
  const write = fs.writeFileSync;
  fs.writeFileSync = (file, data, ...rest) => {
    write(file, String(data).slice(0, 10), ...rest);
    throw new Error("disk full");
  };
  try {
    assert.throws(() => meta.upsertRoomMeta("halfway1", { linkPolicy: "view" }), /disk full/);
  } finally {
    fs.writeFileSync = write;
  }
  assert.equal(meta.readRoomMeta("halfway1")?.teamId, "t1");
  assert.equal(meta.readRoomMeta("halfway1")?.linkPolicy, "off");
});

test("a team request stops being read once it is too large", async () => {
  let sent = 0;
  const body = new ReadableStream({
    pull(controller) {
      sent += 1;
      if (sent > 200) controller.close();
      else controller.enqueue(new Uint8Array(16 * 1024).fill(32));
    },
  });
  const request = new Request("http://x/api/teams/t/sign-in", {
    method: "POST",
    headers: { "x-vimtex-team": "1" },
    body,
    duplex: "half",
  });
  const ctx = { sql: { all: () => [{ id: "t" }] } };
  const res = await handleTeamRequest(ctx, request, "sign-in");
  assert.equal(res.status, 413);
  assert.ok(sent < 20, `read ${sent} pieces`);
});
