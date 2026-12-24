import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { applyTextDiff } from "./merge-text-edit.ts";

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
