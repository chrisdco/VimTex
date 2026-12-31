import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import * as Y from "yjs";
import "../../../evals/alias.mjs";
import { readRoom, writeRoom } from "../../../scripts/room-from-export.mjs";

const { deleteAllSnapshots, deleteYjsState, migrateSchema, writeYjsState } = await import("../src/storage.ts");

const update = (text) => {
  const doc = new Y.Doc();
  doc.getText("codemirror").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
};

/** Tables from the Worker's own code, so a changed schema fails here and not during a recovery. */
function room(fill) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-room-")), "room.sqlite");
  const db = new DatabaseSync(file);
  const sql = {
    exec(query, ...values) {
      if (values.length === 0 && /;\s*\S/.test(query)) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const bound = values.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v));
      const rows = db.prepare(query).all(...bound);
      return { toArray: () => rows };
    },
  };
  migrateSchema(sql);
  fill(sql, db);
  db.close();
  return file;
}

const addVersion = (db, id, label, at, text) =>
  db
    .prepare("INSERT INTO snapshots (id, label, created_at, byte_length, update_blob) VALUES (?, ?, ?, 1, ?)")
    .run(id, label, at, update(text));

test("an exported room gives back its note and every version", () => {
  const file = room((sql, db) => {
    writeYjsState(sql, update("\\alpha now"));
    addVersion(db, "b", "../second: draft", 2_000, "two");
    addVersion(db, "a", "first", 1_000, "one");
  });
  const folder = `${file}-text`;
  assert.deepEqual(writeRoom(file, folder), [
    "note.tex",
    "version-001-1970-01-01T00-00-01-first.tex",
    "version-002-1970-01-01T00-00-02-second draft.tex",
  ]);
  assert.equal(fs.readFileSync(path.join(folder, "note.tex"), "utf8"), "\\alpha now");
  assert.throws(() => writeRoom(file, folder), { code: "EEXIST" }, "an earlier recovery is kept");
});

test("an expired room is empty, and another database is refused", () => {
  const file = room((sql) => {
    writeYjsState(sql, update("gone"));
    deleteYjsState(sql);
    deleteAllSnapshots(sql);
  });
  assert.deepEqual(readRoom(file), { note: null, versions: [] });
  assert.deepEqual(writeRoom(file, `${file}-text`), []);
  const other = `${file}.other`;
  new DatabaseSync(other).exec("CREATE TABLE x (y)");
  assert.throws(() => readRoom(other), /not a VimTex room/);
});
