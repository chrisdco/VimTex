import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import { copyVersion, encodeCodemirror, encodeVersion, restoreVersion, sketchFingerprint } from "../src/yjs-protocol.ts";

const A = { c: 1, p: [10, 10, 200, 100] };
const NOTE = "x\n[sketch:ab12]\n";
const strokes = (d) => d.getMap("sketches").toJSON();

test("versions keep, copy and restore the drawings they mention", () => {
  const live = new Y.Doc();
  live.getMap("sketches").set("ab12/a", A);
  live.getMap("sketches").set("zz99/a", A);
  const saved = encodeVersion(NOTE, live);
  assert.notEqual(sketchFingerprint(saved), "");
  for (const update of [saved, copyVersion(saved)]) {
    const room = new Y.Doc();
    room.getMap("sketches").set("ab12/b", A);
    assert.equal(restoreVersion(room, update), NOTE);
    assert.deepEqual(strokes(room), { "ab12/a": A });
  }
});

test("an old text-only version leaves today's drawing alone", () => {
  const room = new Y.Doc();
  room.getMap("sketches").set("ab12/a", A);
  const old = encodeCodemirror(NOTE);
  assert.equal(sketchFingerprint(old), "");
  assert.equal(restoreVersion(room, old), NOTE);
  assert.deepEqual(strokes(room), { "ab12/a": A });
});
