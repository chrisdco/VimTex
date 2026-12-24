import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import { MAX_SKETCHES, MAX_STROKES, sketchLine } from "./sketch.ts";
import { planSketchPaste, readSketchClip, sketchClipFor } from "./sketch-clipboard.ts";
import { SketchStore } from "./sketch-store.ts";

const A = { c: 1, p: [10, 10, 200, 100] };
const B = { c: 0, p: [5, 5] };
const from = (all) => (id) => (Object.hasOwn(all, id) ? all[id] : []);
const plan = (text, note, copied, kept = {}) => {
  let n = 0;
  return planSketchPaste(text, note, new Map(Object.entries(copied)), from(kept), () => `new${++n}`);
};
const line = sketchLine("ab12");

test("a clip holds the checked strokes of the sketches the text mentions", () => {
  const read = from({ ab12: [A, { c: 9, p: [1, 1] }], other: [B] });
  const clip = readSketchClip(sketchClipFor(`x\n${line}\n`, read, true));
  assert.deepEqual([...clip.strokes], [["ab12", [A]]]);
  assert.equal(clip.line, true);
  assert.equal(sketchClipFor("no sketch", read), null);
  assert.equal(sketchClipFor(sketchLine("empty"), read), null);
});

test("a hostile clip gives good strokes or nothing", () => {
  for (const bad of ["", "{", "null", "[]", "7", '{"sketches":[1]}', '{"sketches":{"ab12":"x"}}',
    '{"sketches":{"ab12":[{"c":0,"p":["<script>",1]}]}}', '{"sketches":{"<b>":[{"c":0,"p":[1,1]}]}}']) {
    assert.equal(readSketchClip(bad).strokes.size, 0, bad);
  }
  assert.equal(readSketchClip(`{"sketches":{"ab12":[{"c":0,"p":[1,1]}]}}${" ".repeat(2_000_000)}`).strokes.size, 0);
  const flood = Object.fromEntries(
    Array.from({ length: 90 }, (_, i) => [`id${100 + i}`, Array(MAX_STROKES + 50).fill(B)]),
  );
  const clip = readSketchClip(JSON.stringify({ sketches: flood }));
  assert.equal(clip.strokes.size, MAX_SKETCHES);
  assert.equal(clip.strokes.get("id100").length, MAX_STROKES);
  // Names that objects already have are only names here.
  assert.equal(readSketchClip('{"sketches":{}}').strokes.get("constructor"), undefined);
  assert.equal(plan(sketchLine("constructor"), "", {}).add.size, 0);
});

test("a new sketch keeps its ID; one the note shows becomes its own copy", () => {
  assert.deepEqual(plan(line, "", { ab12: [A] }), { text: line, add: new Map([["ab12", [A]]]), dropped: 0 });
  const twice = plan(`a\n${line}\n${line}\nb`, line, { ab12: [A] }, { ab12: [A] });
  const copy = sketchLine("new1");
  assert.equal(twice.text, `a\n${copy}\n${copy}\nb`);
  assert.deepEqual(twice.add, new Map([["new1", [A]]]));
  // Only the plain text came through: copy what the note has.
  assert.deepEqual(plan(line, line, {}, { ab12: [A] }).add, new Map([["new1", [A]]]));
});

test("cut and paste keeps the ID, unless the strokes kept under it changed", () => {
  assert.deepEqual(plan(line, "", { ab12: [A] }, { ab12: [A] }), { text: line, add: new Map(), dropped: 0 });
  const other = plan(line, "", { ab12: [A] }, { ab12: [B] });
  assert.equal(other.text, sketchLine("new1"));
  assert.deepEqual(other.add, new Map([["new1", [A]]]));
});

test("no more sketches than a note can hold", () => {
  const note = Array.from({ length: MAX_SKETCHES - 1 }, (_, i) => sketchLine(`full${i}`)).join("\n");
  const two = plan(`${line}\n${sketchLine("cd34")}`, note, { ab12: [A], cd34: [B] });
  assert.deepEqual([...two.add.keys()], ["ab12"]);
  assert.equal(two.dropped, 1);
});

test("pasted strokes keep their order, and a view-only note takes none", () => {
  const doc = new Y.Doc();
  const text = doc.getText("codemirror");
  const store = new SketchStore(doc, text, false);
  const many = Array.from({ length: 60 }, (_, i) => ({ c: 0, p: [i, i] }));
  store.addAll(new Map([["ab12", many]]), line);
  assert.equal(store.add("ab12", A), null);
  assert.deepEqual(store.strokes("ab12").map(({ c, p }) => ({ c, p })), [...many, A]);
  const locked = new Y.Doc();
  new SketchStore(locked, locked.getText("codemirror"), true).addAll(new Map([["ab12", [A]]]), line);
  assert.equal(locked.getMap("sketches").size, 0);
});
