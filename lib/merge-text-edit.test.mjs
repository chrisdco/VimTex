import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { applyTextDiff, mergeTextEdit } from "./merge-text-edit.ts";

function apply(before, after) {
  const doc = new Y.Doc();
  const text = doc.getText();
  text.insert(0, before);
  applyTextDiff(text, after);
  return text.toString();
}

test("applyTextDiff always ends at the wanted text", () => {
  const parts = ["a", "b", "\n", "\n", "line", "😀", "😁", ""];
  const random = () =>
    Array.from(
      { length: Math.floor(Math.random() * 12) },
      () => parts[Math.floor(Math.random() * parts.length)],
    ).join("");
  for (let i = 0; i < 5_000; i += 1) {
    const before = random();
    const after = random();
    assert.equal(apply(before, after), after, JSON.stringify([before, after]));
    assert.equal(mergeTextEdit(before, after, before), after);
    assert.equal(mergeTextEdit(before, before, after), after);
  }
});

test("applyTextDiff leaves unchanged text in place", () => {
  const doc = new Y.Doc();
  const text = doc.getText();
  text.insert(0, "one\ntwo\nthree");
  const caret = Y.createRelativePositionFromTypeIndex(text, 10);
  applyTextDiff(text, "one\nTWO, longer\nthree");
  assert.equal(
    Y.createAbsolutePositionFromRelativePosition(caret, doc).index,
    18,
  );
});

test("an edit made from an old copy keeps what a peer typed since", () => {
  const before = "# Title\nx = 1\n\nEnd";
  const after = "# Title\nx = 2\n\nEnd";
  const live = "# Title\nx = 1\npeer line\n\nEnd, and more";
  assert.equal(
    mergeTextEdit(before, after, live),
    "# Title\nx = 2\npeer line\n\nEnd, and more",
  );
});

test("undoing an applied edit keeps what was typed after it", () => {
  const before = "a\nb\nc";
  const after = "a\nB!\nc";
  assert.equal(mergeTextEdit(after, before, "a\nB!\nc\nnew"), "a\nb\nc\nnew");
});
