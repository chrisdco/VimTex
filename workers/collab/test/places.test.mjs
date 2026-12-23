import assert from "node:assert/strict";
import test from "node:test";
import { authorizeRoom, createViewToken, hashEditSecret } from "../src/auth.ts";
import { MAX_EDITORS, MAX_READERS } from "../src/constants.ts";
import { countPlaces, hasPlace } from "../src/places.ts";

const SECRET = "test-secret";
const EDIT = "test-edit-key";
const ROOM = "room1234";
const META = {
  expired: false,
  passwordHash: null,
  editSecretHash: hashEditSecret(EDIT),
  editSecretLegacy: null,
};

/** Joins the way the room does: verify, check for a place, then take it. */
function join(sockets, creds) {
  const auth = authorizeRoom(ROOM, creds, META, SECRET, "ws");
  assert.equal(auth.ok, true);
  if (!hasPlace(auth.role, sockets)) return null;
  const attachment = structuredClone({ role: auth.role, awarenessIds: [] });
  const socket = { readyState: 1, deserializeAttachment: () => attachment };
  sockets.push(socket);
  return socket;
}

const view = createViewToken(ROOM, SECRET);
const fill = (sockets, creds, count) => {
  for (let i = 0; i < count; i += 1) assert.ok(join(sockets, creds));
};

test("a full audience still leaves every editor place free", () => {
  const sockets = [];
  fill(sockets, { view }, MAX_READERS);
  assert.equal(join(sockets, { view }), null);
  fill(sockets, { edit: EDIT }, MAX_EDITORS);
  assert.equal(join(sockets, { edit: EDIT }), null);
  assert.deepEqual(countPlaces(sockets), {
    editors: MAX_EDITORS,
    readers: MAX_READERS,
  });
});

test("a reader cannot take an editor place by claiming to be one", () => {
  const sockets = [];
  fill(sockets, { view, edit: "made-up" }, MAX_READERS);
  assert.deepEqual(countPlaces(sockets), { editors: 0, readers: MAX_READERS });
  assert.equal(join(sockets, { view, edit: "made-up" }), null);
});

test("an editor leaving frees an editor place, not a reader place", () => {
  const sockets = [];
  fill(sockets, { view }, MAX_READERS);
  fill(sockets, { edit: EDIT }, MAX_EDITORS);
  // Still listed while it closes, as the runtime may do.
  sockets.at(-1).readyState = 2;
  assert.deepEqual(countPlaces(sockets), {
    editors: MAX_EDITORS - 1,
    readers: MAX_READERS,
  });
  assert.equal(join(sockets, { view }), null);
  assert.ok(join(sockets, { edit: EDIT }));
  assert.equal(join(sockets, { edit: EDIT }), null);
});

test("a reader leaving frees one reader place", () => {
  const sockets = [];
  fill(sockets, { view }, MAX_READERS);
  sockets[0].readyState = 3;
  assert.ok(join(sockets, { view }));
  assert.equal(join(sockets, { view }), null);
});
