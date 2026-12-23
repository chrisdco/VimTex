import assert from "node:assert/strict";
import { test } from "node:test";
import { equationCommentAt, isEquationOpen } from "./reading-lines.ts";

const slice = (line, eq) => [
  line.slice(eq.mathFrom, eq.mathTo),
  line.slice(eq.mathTo, eq.to),
];

test("splits an equation from the comment after it", () => {
  const line = "\\[ I^2 = \\pi \\]  % the bracket is one half";
  assert.deepEqual(slice(line, equationCommentAt(line, 0)), [
    "\\[ I^2 = \\pi \\]",
    "  % the bracket is one half",
  ]);
});

test("offsets count from the start of the document", () => {
  assert.deepEqual(equationCommentAt("  \\[ x \\] % why", 100), {
    lineFrom: 100,
    mathFrom: 102,
    mathTo: 109,
    to: 115,
  });
});

test("an escaped percent sign inside the equation is not a comment", () => {
  const line = "\\[ 5\\% \\] % five percent";
  assert.deepEqual(slice(line, equationCommentAt(line, 0)), [
    "\\[ 5\\% \\]",
    " % five percent",
  ]);
  assert.equal(equationCommentAt("\\[ 5\\% \\]", 0), null);
});

test("leaves every other line alone", () => {
  for (const line of [
    "",
    "\\[ x \\]",
    "\\[ x \\] %",
    "\\[ x \\] and words % note",
    "So \\[ x \\] % note",
    "\\( x \\) % note",
    "% \\[ x \\] % note",
    "\\[ x % \\] y",
    "\\[ x",
  ]) {
    assert.equal(equationCommentAt(line, 0), null, line);
  }
});

test("a long line without a closing bracket stays quick", () => {
  const started = performance.now();
  equationCommentAt("\\[" + "\\a ".repeat(20000), 0);
  assert.ok(performance.now() - started < 200);
});

test("the equation is open from its first to its last position", () => {
  const eq = equationCommentAt("\\[ x \\] % why", 0);
  assert.deepEqual(
    [0, 7, 8, 13].map((caret) => isEquationOpen(eq, caret)),
    [true, true, false, false],
  );
});
