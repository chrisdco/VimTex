import assert from "node:assert/strict";
import test from "node:test";

const mock = () => {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};
globalThis.window = {};
globalThis.localStorage = mock();
globalThis.sessionStorage = mock();

const {
  applyMerge,
  forgetRooms,
  loadRoomsState,
  putStartNote,
  restoreRooms,
  takeStartNote,
  updateRoomEntry,
} = await import("./room-library-storage.ts");
const { clearRecentRooms, recordRecentRoom } = await import("./recent-rooms.ts");
const { saveRoomAccess } = await import("./room-access.ts");

const reset = () => {
  localStorage.map.clear();
  sessionStorage.map.clear();
};
const dump = () =>
  Object.fromEntries(
    [...localStorage.map].map(([k, v]) => [k, k.includes(":note:") ? v : JSON.parse(v)]),
  );

test("forget removes every trace and undo puts it all back", () => {
  reset();
  for (const id of ["aaaa", "bbbb"]) {
    recordRecentRoom(id);
    saveRoomAccess(id, { edit: `${id}-edit-key` });
    updateRoomEntry(id, { title: id, pinned: true });
    localStorage.setItem(`vimtex:note:${id}`, "text");
    localStorage.setItem(`vimtex:aiRoom:${id}`, "{}");
    localStorage.setItem(`vimtex:unsent:${id}`, "{}");
  }
  localStorage.setItem(
    "vimtex:tabs",
    JSON.stringify({ tabs: [{ roomId: "aaaa" }, { roomId: "bbbb" }], activeRoomId: "bbbb" }),
  );
  sessionStorage.setItem("vimtex:roomAuth:aaaa", "token");
  const before = dump();

  const forgotten = forgetRooms(["aaaa"]);
  const left = JSON.stringify([...localStorage.map, ...sessionStorage.map]);
  assert.ok(!left.includes("aaaa"), left);
  assert.ok(left.includes("bbbb-edit-key"));

  restoreRooms(forgotten);
  assert.deepEqual(dump(), before);
});

test("renaming back to nothing removes the private name", () => {
  reset();
  updateRoomEntry("aaaa", { name: "Mine", title: "T" });
  updateRoomEntry("aaaa", { name: undefined });
  assert.deepEqual(loadRoomsState().library, { aaaa: { title: "T" } });
});

test("clearing recent rooms clears this list too", () => {
  reset();
  updateRoomEntry("aaaa", { title: "T" });
  clearRecentRooms();
  assert.deepEqual(loadRoomsState().library, {});
});

test("an import that the browser cannot store is reported", () => {
  reset();
  const merge = {
    library: { aaaa: {} },
    keys: { aaaa: { edit: "12345678" } },
    added: ["aaaa"],
    updated: [],
    unchanged: [],
    conflicts: [],
  };
  assert.equal(applyMerge(merge), true);
  reset();
  const { setItem } = localStorage;
  localStorage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  assert.equal(applyMerge(merge), false);
  localStorage.setItem = setItem;
});

test("a large import writes the keys once", () => {
  reset();
  const ids = Array.from({ length: 1000 }, (_, i) => `room${i}`);
  let writes = 0;
  const { setItem } = localStorage;
  localStorage.setItem = (k, v) => {
    writes += 1;
    setItem(k, v);
  };
  const ok = applyMerge({
    library: Object.fromEntries(ids.map((id) => [id, {}])),
    keys: Object.fromEntries(ids.map((id) => [id, { edit: "e".repeat(32) }])),
    added: ids,
    updated: [],
    unchanged: [],
    conflicts: [],
    keptViewOnly: [],
  });
  localStorage.setItem = setItem;
  assert.equal(ok, true);
  assert.equal(writes, 2);
});

test("a start note is handed over once per page load", () => {
  reset();
  assert.equal(takeStartNote("aaaa"), null);
  putStartNote("aaaa", "# Hello");
  assert.equal(takeStartNote("aaaa"), "# Hello");
  assert.equal(sessionStorage.map.size, 0);
});
