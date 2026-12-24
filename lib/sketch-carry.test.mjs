import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import * as Y from "yjs";
import { MAX_STROKES, sketchLine } from "./sketch.ts";
import { carrySketches } from "./sketch-carry.ts";

process.env.ROOM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "vimtex-sketch-"));
process.env.ROOM_SECRET = "sketch-test-secret";
const require = createRequire(import.meta.url);
const { createSnapshot, forkSnapshot, readSnapshotUpdate, restoreLiveCodemirror } =
  require("../scripts/y-ws/room-snapshots.js");
const { getYDoc } = require("../scripts/y-ws/utils.js");

const A = { c: 1, p: [10, 10, 200, 100] };
const B = { c: 0, p: [5, 5] };
const NOTE = `x\n${sketchLine("ab12")}\n`;
function doc(strokes, text = "") {
  const d = new Y.Doc();
  if (text) d.getText("codemirror").insert(0, text);
  for (const [key, value] of Object.entries(strokes)) d.getMap("sketches").set(key, value);
  return d;
}
const strokes = (d) => d.getMap("sketches").toJSON();

test("only checked strokes of mentioned sketches are carried", () => {
  const to = doc({});
  carrySketches(
    doc({ "ab12/a": A, "ab12/b": { c: 9, p: [1, 1] }, "ab12/<x>": A, "other/a": A }),
    to, NOTE,
  );
  assert.deepEqual(strokes(to), { "ab12/a": A });
});

test("a flood of strokes is cut off", () => {
  const many = Object.fromEntries(Array.from({ length: MAX_STROKES + 9 }, (_, i) => [`ab12/${i}`, B]));
  const to = doc({});
  carrySketches(doc(many), to, NOTE);
  assert.equal(to.getMap("sketches").size, MAX_STROKES);
});

test("restoring replaces that drawing and leaves the others", () => {
  const to = doc({ "ab12/b": B, "cd34/a": B });
  carrySketches(doc({ "ab12/a": A }), to, NOTE);
  assert.deepEqual(strokes(to), { "ab12/a": A, "cd34/a": B });
});

test("a version without drawings leaves today's alone", () => {
  const to = doc({ "ab12/b": B });
  carrySketches(doc({}, NOTE), to, NOTE);
  assert.deepEqual(strokes(to), { "ab12/b": B });
});

test("a fork opens with the drawings, and a restore reaches the live room", () => {
  const saved = doc({ "ab12/a": A }, NOTE);
  const snap = createSnapshot("sketchroom1", Y.encodeStateAsUpdate(saved), "v1");
  const fork = forkSnapshot("sketchroom1", snap.id, { carry: carrySketches });
  assert.deepEqual(strokes(getYDoc(fork.roomId)), { "ab12/a": A });

  const live = getYDoc("sketchroom1");
  live.getMap("sketches").set("ab12/b", B);
  const old = new Y.Doc();
  Y.applyUpdate(old, readSnapshotUpdate("sketchroom1", snap.id));
  restoreLiveCodemirror("sketchroom1", NOTE, (d) => carrySketches(old, d, NOTE));
  assert.deepEqual(strokes(live), { "ab12/a": A });
});

test("the same text with a new drawing is a new version", () => {
  const save = (s) => createSnapshot("sketchroom2", Y.encodeStateAsUpdate(doc(s, NOTE)), "v").id;
  const first = save({ "ab12/a": A });
  assert.equal(save({ "ab12/a": A }), first);
  assert.notEqual(save({ "ab12/a": A, "ab12/b": B }), first);
});
