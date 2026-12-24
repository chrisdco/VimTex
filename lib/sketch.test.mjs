import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import * as Y from "yjs";
import { noteToOverleafBody, toMarkdownMathFile, wrapAsOverleafDocument } from "./export.ts";
import { renderNoteParts, renderNoteToHtml } from "./render-note.ts";
import { SketchStore, setSketchStore } from "./sketch-store.ts";
import {
  MAX_SKETCHES, MAX_STROKES, MAX_STROKE_POINTS, MAX_SKETCH_POINTS,
  cleanStroke, cleanStrokes, sketchIdOf, sketchLine, strokeHit, strokePath, thinPoints,
} from "./sketch.ts";

const LINE = { c: 1, p: [10, 10, 200, 100] };
function open(note = "", readOnly = false, doc = new Y.Doc()) {
  const text = doc.getText("codemirror");
  if (note) text.insert(0, note);
  const store = new SketchStore(doc, text, readOnly);
  setSketchStore(store);
  return { doc, text, store };
}
afterEach(() => setSketchStore(null));

test("only a whole line with a short plain ID is a sketch", () => {
  assert.equal(sketchIdOf("[sketch:ab12]"), "ab12");
  for (const line of ["see [sketch:ab12]", "[sketch:]", "[sketch:AB12]", '[sketch:a"b1]', `[sketch:${"a".repeat(17)}]`])
    assert.equal(sketchIdOf(line), null, line);
});

test("strokes with anything odd in them are dropped", () => {
  assert.deepEqual(cleanStroke({ ...LINE, extra: "x" }), LINE);
  for (const bad of [
    null, "x", { c: 3, p: [1, 1] }, { c: "red", p: [1, 1] }, { c: "__proto__", p: [1, 1] },
    { c: 0, p: [] }, { c: 0, p: [1] }, { c: 0, p: [1.5, 1] }, { c: 0, p: [NaN, 1] },
    { c: 0, p: [-1, 1] }, { c: 0, p: [801, 1] }, { c: 0, p: [1, 451] },
    { c: 0, p: ['"/><script>', 1] }, { c: 0, p: Array(MAX_STROKE_POINTS * 2 + 2).fill(1) },
  ]) assert.equal(cleanStroke(bad), null, JSON.stringify(bad));
});

test("a flood of strokes or points is cut off", () => {
  assert.equal(cleanStrokes(Array(MAX_STROKES + 50).fill(LINE)).length, MAX_STROKES);
  const long = { c: 0, p: Array(MAX_STROKE_POINTS * 2).fill(5) };
  const kept = cleanStrokes(Array(100).fill(long));
  assert.equal(kept.length, MAX_SKETCH_POINTS / MAX_STROKE_POINTS);
});

test("points are rounded, kept inside and thinned without losing the shape", () => {
  const straight = Array.from({ length: 200 }, (_, i) => [i + 0.3, i + 0.2]).flat();
  assert.deepEqual(thinPoints(straight), [0, 0, 199, 199]);
  assert.deepEqual(thinPoints([-20, 9999]), [0, 450]);
  const wild = Array.from({ length: 5000 }, (_, i) => [(i * 37) % 800, (i * 91) % 450]).flat();
  const thin = thinPoints(wild);
  assert.ok(thin.length <= MAX_STROKE_POINTS * 2);
  assert.ok(cleanStroke({ c: 0, p: thin }));
});

test("corners stay sharp", () => {
  assert.equal(strokePath([0, 0, 50, 90, 99, 0]), "M0 0L50 90L99 0");
});

test("the eraser touches the line, not only its points", () => {
  assert.ok(strokeHit(LINE, 105, 55, 5));
  assert.ok(!strokeHit(LINE, 105, 95, 5));
});

test("strokes sync, and undo takes back only your own", () => {
  const a = open("[sketch:ab12]\n");
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(a.doc));
  a.doc.on("update", (u, from) => from !== "net" && Y.applyUpdate(other, u, "net"));
  other.on("update", (u, from) => from !== "net" && Y.applyUpdate(a.doc, u, "net"));
  const b = new SketchStore(other, other.getText("codemirror"), false);
  const undo = a.store.undoManager();
  assert.equal(a.store.add("ab12", LINE), null);
  assert.equal(b.add("ab12", { c: 2, p: [5, 5] }), null);
  assert.equal(a.store.strokes("ab12").length, 2);
  undo.undo();
  undo.undo();
  assert.deepEqual(b.strokes("ab12").map((s) => s.c), [2]);
});

test("an open sketch hears that its line was deleted, and can be put back once", () => {
  const { store, text } = open("one\n[sketch:ab12]");
  store.add("ab12", LINE);
  let heard = 0;
  const stop = store.onNoteChange(() => (heard += 1));
  assert.ok(store.inNote("ab12"));
  text.delete(3, text.length - 3);
  assert.equal(heard, 1);
  assert.ok(!store.inNote("ab12"));
  store.putBack("ab12");
  store.putBack("ab12");
  assert.equal(text.toString(), "one\n[sketch:ab12]\n");
  assert.equal(store.strokes("ab12").length, 1);
  stop();
  text.insert(0, "x");
  assert.equal(heard, 2);
  const view = open("hi", true);
  view.store.putBack("ab12");
  assert.equal(view.text.toString(), "hi");
});

test("limits speak plainly, and view-only adds nothing", () => {
  const { store } = open();
  for (let i = 0; i < MAX_STROKES; i += 1) store.add("ab12", LINE);
  assert.match(store.add("ab12", LINE), /full/);
  assert.equal(store.strokes("ab12").length, MAX_STROKES);
  for (let i = 0; i < MAX_SKETCHES; i += 1) assert.ok("id" in store.insert(null));
  assert.match(store.insert(null).problem, /can hold 20/);
  const view = open("hi", true);
  assert.match(view.store.add("ab12", LINE), /not draw/);
  assert.ok("problem" in view.store.insert(null));
  assert.equal(view.text.toString(), "hi");
});

test("a new sketch goes on its own line after the caret's", () => {
  const { store, text } = open("one\ntwo");
  const { id } = store.insert(1);
  assert.equal(text.toString(), `one\n${sketchLine(id)}\ntwo`);
});

test("a new sketch never lands inside an equation", () => {
  const equation = "\\[\\begin{aligned}\na &= b \\\\\n&= c\n\\end{aligned}\\]";
  const { store, text } = open(`one\n${equation}\ntwo`);
  const { id } = store.insert(text.toString().indexOf("a &= b") + 2);
  assert.equal(text.toString(), `one\n${equation}\n${sketchLine(id)}\ntwo`);
});

test("strokes of long-deleted sketches do not pile up", () => {
  const { store, text } = open();
  for (let i = 0; i < 60; i += 1) {
    text.delete(0, text.length);
    store.add(store.insert(null).id, LINE);
  }
  assert.ok(new Set([...store.map.keys()].map((k) => k.split("/")[0])).size <= MAX_SKETCHES * 2);
});

test("preview shows the drawing, or a quiet empty block", () => {
  const { doc, store } = open("a\n[sketch:ab12]\nb");
  const parts = () => renderNoteParts("a\n[sketch:ab12]\nb");
  assert.equal(parts().length, 3);
  assert.match(parts()[1].html, /Empty sketch.*data-sketch="ab12"/);
  const before = parts()[1].key;
  store.add("ab12", LINE);
  doc.getMap("sketches").set("ab12/zz", { c: 0, p: ['"><script>', 1] });
  const { html, key } = parts()[1];
  assert.notEqual(key, before);
  assert.match(html, /<path d="M10 10L200 100" stroke="#e5484d"\/>/);
  assert.doesNotMatch(html, /script/);
  assert.doesNotMatch(renderNoteToHtml("[sketch:ab12]"), /button/);
  open("", true);
  assert.doesNotMatch(renderNoteParts("[sketch:ab12]")[0].html, /button/);
});

test("exports: a picture in Markdown, a comment in LaTeX", () => {
  const { store } = open();
  store.add("ab12", { c: 0, p: [1, 2, 3, 4] });
  const md = toMarkdownMathFile("a\n[sketch:ab12]\n[sketch:zz99]");
  const data = /^!\[Sketch\]\(data:image\/svg\+xml;base64,([^)]+)\)$/m.exec(md)[1];
  const svg = atob(data);
  assert.match(svg, /^<svg xmlns=.*stroke="#1f2937"/);
  assert.doesNotMatch(svg, /currentColor/);
  assert.match(md, /<!-- Empty sketch -->/);
  const tex = wrapAsOverleafDocument("a\n[sketch:ab12]\nb_1");
  assert.match(tex, /^% A sketch was here in VimTex \(ab12\)\.$/m);
  assert.equal(typeof noteToOverleafBody("x"), "string");
});
