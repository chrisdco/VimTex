import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import * as awarenessProtocol from "y-protocols/awareness";
import {
  createRoomAwareness,
  encodeAwarenessUpdate,
  handleIncoming,
  nextAwarenessIds,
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
