import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import * as Y from "yjs";
import "../../../evals/alias.mjs";
import { encodeDocUpdate } from "../src/yjs-protocol.ts";

/** How often a room writes its note: the free plan counts rows written. */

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
const { RoomObject } = await import("../src/room-object.ts");

function openRoom(people) {
  const db = new DatabaseSync(":memory:");
  let writes = 0;
  const sql = {
    exec(query, ...values) {
      if (/INSERT INTO yjs_state/.test(query)) writes += 1;
      if (values.length === 0 && /;\s*\S/.test(query)) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const rows = db.prepare(query).all(...values);
      return { toArray: () => rows };
    },
  };
  const sockets = Array.from({ length: people }, () => {
    let kept = { role: "edit", awarenessIds: [] };
    return {
      readyState: 1,
      send() {},
      serializeAttachment: (next) => (kept = next),
      deserializeAttachment: () => kept,
    };
  });
  const room = new RoomObject(
    { storage: { sql }, getWebSockets: () => sockets, blockConcurrencyWhile: (run) => run() },
    {},
  );
  const typed = new Y.Doc();
  typed.on("update", (update) => (typed.last = encodeDocUpdate(update)));
  return {
    writes: () => writes,
    async type(text) {
      typed.getText("codemirror").insert(0, text);
      await room.webSocketMessage(sockets[0], typed.last.slice().buffer);
    },
    async leave() {
      const ws = sockets[0];
      ws.readyState = 3;
      await room.webSocketClose(ws);
      sockets.shift();
    },
    text: () => {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, db.prepare("SELECT update_blob FROM yjs_state").get().update_blob);
      return doc.getText("codemirror").toString();
    },
  };
}

test("a class leaving writes the note once for the edit and once at the end", async () => {
  const room = openRoom(30);
  await room.type("notes");
  await room.leave();
  assert.equal(room.writes(), 1, "the edit is safe at once");
  assert.equal(room.text(), "notes");
  for (let left = 29; left > 0; left -= 1) await room.leave();
  assert.equal(room.writes(), 2);
});
