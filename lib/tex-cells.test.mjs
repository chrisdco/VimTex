import assert from "node:assert/strict";
import test from "node:test";
import { cellMove } from "./tex-cells.ts";

/** `|` marks the caret, before and after. */
function press(marked, direction = 1) {
  const head = marked.indexOf("|");
  const doc = marked.replace("|", "");
  const move = cellMove(doc, head, direction);
  if (!move) return null;
  const next = doc.slice(0, move.from) + move.insert + doc.slice(move.to);
  return `${next.slice(0, move.caret)}|${next.slice(move.caret)}`;
}

test("Tab adds a column while the first row is being written", () => {
  assert.equal(
    press("\\begin{pmatrix}\n  1|\n\\end{pmatrix}"),
    "\\begin{pmatrix}\n  1 & |\n\\end{pmatrix}",
  );
  assert.equal(press("\\begin{pmatrix}\n1|"), "\\begin{pmatrix}\n1 & |");
});

test("Tab goes to the next cell that is already there", () => {
  assert.equal(
    press("\\begin{pmatrix} 1| & 2 \\\\ 3 & 4 \\end{pmatrix}"),
    "\\begin{pmatrix} 1 & 2| \\\\ 3 & 4 \\end{pmatrix}",
  );
  assert.equal(
    press("\\begin{pmatrix} 1 & 2| \\\\ 3 & 4 \\end{pmatrix}"),
    "\\begin{pmatrix} 1 & 2 \\\\ 3| & 4 \\end{pmatrix}",
  );
});

test("Tab in a full last row starts a new one, keeping the indent", () => {
  assert.equal(
    press("\\begin{pmatrix}\n  1 & 2 \\\\\n  3 & 4|\n\\end{pmatrix}"),
    "\\begin{pmatrix}\n  1 & 2 \\\\\n  3 & 4 \\\\\n  |\n\\end{pmatrix}",
  );
});

test("Tab in a short row adds the missing column", () => {
  assert.equal(
    press("\\begin{pmatrix}\n  1 & 2 \\\\\n  3|\n\\end{pmatrix}"),
    "\\begin{pmatrix}\n  1 & 2 \\\\\n  3 & |\n\\end{pmatrix}",
  );
});

test("Shift-Tab goes back a cell and stops at the first", () => {
  assert.equal(
    press("\\begin{pmatrix} 1 & 2 \\\\ 3| & 4 \\end{pmatrix}", -1),
    "\\begin{pmatrix} 1 & 2| \\\\ 3 & 4 \\end{pmatrix}",
  );
  assert.equal(
    press("\\begin{pmatrix} 1| & 2 \\end{pmatrix}", -1),
    "\\begin{pmatrix} 1| & 2 \\end{pmatrix}",
  );
});

test("a matrix inside aligned has its own cells; \\& and {&} are not cells", () => {
  assert.equal(
    press("\\begin{aligned} A| &= \\begin{pmatrix} 1 & 2 \\end{pmatrix} \\end{aligned}"),
    "\\begin{aligned} A &= \\begin{pmatrix} 1 & 2 \\end{pmatrix}| \\end{aligned}",
  );
  assert.equal(
    press("\\begin{cases} a \\& b| & c \\end{cases}"),
    "\\begin{cases} a \\& b & c| \\end{cases}",
  );
});

test("outside such an environment Tab is left alone", () => {
  assert.equal(press("just prose|"), null);
  assert.equal(press("\\begin{pmatrix} 1 \\end{pmatrix} after|"), null);
  assert.equal(press("\\[ \\begin{pmatrix} 1 & 2 \\] later|"), null);
  assert.equal(press("\\begin{equation} x| \\end{equation}"), null);
});
