import assert from "node:assert/strict";
import test from "node:test";
import { findRooms } from "./room-list.ts";
import { day } from "./words.ts";

const at = (d) => new Date(2026, 2, d).getTime();
const room = (id, title, by, added, opened = null) => ({
  id, title, addedBy: by, addedByName: by, addedAt: at(added), openedAt: opened && at(opened),
  defaultAccess: "edit", linkPolicy: "off", access: "edit",
});
const rooms = [
  room("a", "Optics 10", "Ana", 1, 9),
  room("b", "optics 2", "Ben", 3),
  room("c", "Entropy", "Ana", 5, 6),
];
const ids = (opts) => findRooms(rooms, { query: "", addedBy: "", sort: "opened", ...opts }).map((r) => r.id);

test("rooms are found by title, person and date, in any order of words", () => {
  assert.deepEqual(ids({ query: "ana OPTICS" }), ["a"]);
  assert.deepEqual(ids({ query: day(at(3)) }), ["b"]);
  assert.deepEqual(ids({ query: "nothing" }), []);
  assert.deepEqual(ids({ addedBy: "Ana" }), ["a", "c"]);
});

test("rooms sort by last opened, last changed, date added, or title with numbers in order", () => {
  assert.deepEqual(ids({}), ["a", "c", "b"]);
  // b changed last; the others never said, so the day they were added counts.
  const changed = rooms.map((r) => (r.id === "b" ? { ...r, changedAt: at(8) } : { ...r, changedAt: null }));
  assert.deepEqual(
    findRooms(changed, { query: "", addedBy: "", sort: "changed" }).map((r) => r.id), ["b", "c", "a"],
  );
  assert.deepEqual(ids({ sort: "added" }), ["c", "b", "a"]);
  assert.deepEqual(ids({ sort: "title" }), ["c", "b", "a"]);
});
