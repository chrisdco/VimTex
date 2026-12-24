import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import { createRequire } from "node:module";
import * as encoding from "lib0/encoding";
import {
  createRoomAwareness,
  encodeAwarenessUpdate,
  handleIncoming,
  nextAwarenessIds,
  presenceFits,
} from "../src/yjs-protocol.ts";

test("only the sender's socket owns the ids it announced", () => {
  assert.deepEqual(nextAwarenessIds([], true, [7], []), [7]);
  assert.deepEqual(nextAwarenessIds([3], false, [7], []), [3]);
});

test("a reconnect moves the id off the old socket", () => {
  assert.deepEqual(nextAwarenessIds([7], false, [7], []), []);
  assert.deepEqual(nextAwarenessIds([], true, [7], []), [7]);
});

test("unchanged ownership returns the same array, so nothing is rewritten", () => {
  const ids = [7];
  assert.equal(nextAwarenessIds(ids, true, [7], []), ids);
  assert.equal(nextAwarenessIds(ids, false, [9], []), ids);
});

test("removed ids are dropped", () => {
  assert.deepEqual(nextAwarenessIds([7, 8], true, [], [7]), [8]);
});

test("a view-only guest's follow state reaches the room unchanged", () => {
  const client = new awarenessProtocol.Awareness(new Y.Doc());
  const live = { at: { i: [5, 9], k: 1 }, f: 5 };
  client.setLocalState({ user: { name: "Guest" }, live });
  const room = createRoomAwareness();
  handleIncoming(
    () => assert.fail("following must not load the note"),
    room,
    encodeAwarenessUpdate(client, [client.clientID]),
    "view",
    {},
  );
  assert.deepEqual(room.getStates().get(client.clientID).live, live);
  client.destroy();
});

test("a cursor renewal names its sender and never loads the note", () => {
  const client = new awarenessProtocol.Awareness(new Y.Doc());
  client.setLocalState({ user: { name: "A" } });
  const room = createRoomAwareness();
  const sender = {};
  let origin = null;
  room.on("update", (_changes, from) => (origin = from));

  const reply = handleIncoming(
    () => assert.fail("presence must not load the note"),
    room,
    encodeAwarenessUpdate(client, [client.clientID]),
    "edit",
    sender,
  );

  assert.equal(reply, null);
  assert.equal(origin, sender);
  assert.equal(room.getStates().get(client.clientID).user.name, "A");
  client.destroy();
});

/** A presence update as anyone with a link could write it by hand. */
function announce(ids, state, clock = 1) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, ids.length);
  for (const id of ids) {
    encoding.writeVarUint(encoder, id);
    encoding.writeVarUint(encoder, clock);
    encoding.writeVarString(encoder, JSON.stringify(state));
  }
  return encoding.toUint8Array(encoder);
}
const range = (from, n) => Array.from({ length: n }, (_, i) => from + i);
const node = createRequire(import.meta.url)("../../../scripts/y-ws/utils.js");

for (const [host, fits] of [["Worker", presenceFits], ["Node", node.presenceFits]]) {
  test(`${host}: one socket can't fill the room with people`, () => {
    const room = createRoomAwareness();
    const user = { user: { name: "A" } };
    assert.equal(fits(room, announce([1], user), 0), true);
    assert.equal(fits(room, announce(range(1, 64), user), 0), true, "a full room repeated");
    assert.equal(fits(room, announce(range(1, 5000), {}), 0), false);
    assert.equal(fits(room, announce([1], { x: "x".repeat(9000) }), 0), false);
    assert.equal(fits(room, announce([101], user), 100), false, "little by little");
    awarenessProtocol.applyAwarenessUpdate(room, announce([7], user), null);
    assert.equal(fits(room, announce([7], user, 2), 100), true, "a renewal is not a new person");
    assert.equal(fits(room, announce([7], null, 3), 100), true, "leaving always works");
  });

  test(`${host}: people who left are forgotten in the end`, () => {
    const room = createRoomAwareness();
    awarenessProtocol.applyAwarenessUpdate(room, announce(range(1, 3000), {}), null);
    awarenessProtocol.applyAwarenessUpdate(room, announce(range(2, 2999), null, 2), null);
    fits(room, announce([1], {}, 2), 1);
    assert.deepEqual([...room.meta.keys()], [1]);
  });
}

test("a view-only guest's flood of names never reaches the room", () => {
  const room = createRoomAwareness();
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 1);
  encoding.writeVarUint8Array(encoder, announce(range(1, 50_000), {}));
  handleIncoming(() => assert.fail(), room, encoding.toUint8Array(encoder), "view", {});
  assert.equal(room.getStates().size, 0);
});
