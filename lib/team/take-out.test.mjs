import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "../../evals/alias.mjs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, v),
  removeItem: (k) => store.delete(k),
};
globalThis.sessionStorage = globalThis.localStorage;
globalThis.window = { location: { href: "http://site.test/team", search: "", hash: "" } };

const { takeRoomOut } = await import("./take-out.ts");
const { loadRoomAccess, saveRoomAccess } = await import("../room-access.ts");
const { loadRoomLibrary, updateRoomEntry } = await import("../room-library-storage.ts");
const { NEW_EDIT_KEY } = await import("./contract.ts");

let roomKey;
let answers;
let deletes;
beforeEach(() => {
  store.clear();
  roomKey = null;
  deletes = [];
  updateRoomEntry("room1", { team: "t00000000000000000000" });
});
globalThis.fetch = async (url, init = {}) => {
  if (init.method === "DELETE") {
    const key = init.headers["x-vimtex-edit"];
    deletes.push(key);
    return answers(key);
  }
  const ok = roomKey !== null && init.headers["x-vimtex-edit"] === roomKey;
  return Response.json(ok ? { snapshots: [] } : { error: "no" }, { status: ok ? 200 : 403 });
};
const room = { id: "room1", title: "Knots" };

test("the key is saved, and the room opens by it instead of through the team", async () => {
  answers = (key) => Response.json({ edit: (roomKey = key) });
  const edit = await takeRoomOut("t00000000000000000000", room);
  assert.match(edit, NEW_EDIT_KEY);
  assert.equal(loadRoomAccess("room1").edit, edit);
  assert.equal(loadRoomLibrary().room1.team, undefined);
});

test("a lost answer does not lose the room", async () => {
  answers = (key) => {
    roomKey = key;
    throw new TypeError("network");
  };
  assert.equal(await takeRoomOut("t00000000000000000000", room), roomKey);
  assert.equal(loadRoomAccess("room1").edit, roomKey);
});

test("a refusal keeps the key and team this browser had, and the next try asks for the same key", async () => {
  saveRoomAccess("room1", { edit: "old-link-key" });
  answers = () => Response.json({ error: "no" }, { status: 403 });
  await assert.rejects(takeRoomOut("t00000000000000000000", room), /no/);
  assert.equal(loadRoomAccess("room1").edit, "old-link-key");
  assert.equal(loadRoomLibrary().room1.team, "t00000000000000000000");
  answers = (key) => Response.json({ edit: (roomKey = key) });
  await takeRoomOut("t00000000000000000000", room);
  assert.equal(deletes[0], deletes[1]);
});
