import assert from "node:assert/strict";
import test from "node:test";
import {
  parseDraft,
  parseNote,
  renderNoteDiagnostics,
  renderNoteParts,
  renderNoteToHtml,
  renderTexDraft,
} from "./render-note.ts";
import { markdownDollarsToVimtex } from "./math-delimiters.ts";
import { partAt, scrollTopToShow } from "./preview-place.ts";

const math = (parse, text) =>
  parse(text)
    .filter((seg) => seg.type === "math")
    .map((seg) => text.slice(seg.from, seg.to));

test("every keystroke of an aligned equation has something to draw", () => {
  const tex =
    "\\begin{aligned}\n\\det(A - \\lambda I) &= \\frac{1}{2} + x^{2} \\\\\n&= \\left( \\sqrt{3} \\right)\n\\end{aligned}";
  const blank = [];
  // Until the environment has its name there is nothing to draw.
  for (let i = "\\begin{aligned}\n\\det(".length; i <= tex.length; i += 1) {
    if (renderTexDraft(tex.slice(0, i), true) === null) blank.push(tex.slice(0, i));
  }
  assert.deepEqual(blank, []);
});

test("an edit in the middle of a finished equation still draws", () => {
  const at = (marked) => {
    const caret = marked.indexOf("|");
    return renderTexDraft(marked.replace("|", ""), true, caret);
  };
  assert.ok(at("\\begin{aligned} a &= \\frac{1| \\\\ &= 2 \\end{aligned}"));
  assert.ok(at("x + \\lam| = 3"));
  assert.ok(at("x^| + 1"));
});

test("a new \\[ does not swallow the lecture below it", () => {
  const note = "\\[\nx = 1\n\n## Next\nText \\(y\\) and\n\\[ z \\]\n";
  assert.deepEqual(math(parseNote, note), ["\\(y\\)", "\\[ z \\]"]);
  assert.deepEqual(math(parseDraft, note), ["\\[\nx = 1", "\\(y\\)", "\\[ z \\]"]);
});

test("an open equation stops where the prose goes on", () => {
  assert.deepEqual(math(parseDraft, "\\[\nx = 1\nSo the claim holds."), ["\\[\nx = 1"]);
  assert.deepEqual(math(parseDraft, "Let \\(x + 1 be odd"), ["\\(x + 1"]);
  assert.deepEqual(math(parseDraft, "\\[ x \\text{ if it is"), ["\\[ x \\text{ if it is"]);
  assert.deepEqual(math(parseDraft, "Write \\( and \\) or \\["), ["\\( and \\)"]);
});

test("a \\[ just typed on its own line is not shown as text", () => {
  for (const note of ["one\n\\[", "one\n\\[\n", "one\n\\[\n\n\\]\ntwo"]) {
    const html = renderNoteParts(note).map((part) => part.html).join("");
    assert.doesNotMatch(html.replace(/data-tex="[^"]*"/g, ""), /\\[[\]]/, note);
  }
  // The starter note's instructions are.
  assert.match(renderNoteParts("Display with \\[ \\]:")[0].html, /\\\[ \\\]/);
});

test("a row gap like \\\\[4pt] is not an opener", () => {
  const note = "\\[\n\\begin{aligned} a \\\\[4pt] b \\end{aligned}\n\\]";
  assert.deepEqual(math(parseNote, note), [note]);
});

test("export keeps an unfinished equation as the text it is", () => {
  assert.match(renderNoteToHtml("\\[ x = 1"), /\\\[/);
});

test("preview blocks know which source they show", () => {
  const note = "# T\n\none\ntwo \\(x\\)\n\n\\[ y \\]\n";
  const parts = renderNoteParts(note);
  assert.deepEqual(
    parts.map((part) => note.slice(part.from, part.to)),
    ["# T", "one\ntwo \\(x\\)", "\\[ y \\]"],
  );
  assert.equal(partAt(parts, note.indexOf("two")), 1);
  assert.equal(partAt(parts, note.indexOf("y")), 2);
});

test("errors say what to do, without parser words", () => {
  const say = (text) => renderNoteDiagnostics(text).map((d) => d.message);
  assert.deepEqual(say("\\(\\lamda\\)"), [
    "\\lamda is not a command here. Check the spelling.",
  ]);
  assert.deepEqual(say("\\[ x"), ["This \\[ has no closing \\]."]);
  for (const bad of ["\\(\\frac{1}\\)", "\\(x&y\\)", "\\(x}\\)", "\\(\\left(x\\)", "\\(x^\\)", "\\(x^2^3\\)", "\\[\\begin{pmatrix}1\\]", "\\[\\begin{pmatrix}1\\end{bmatrix}\\]", "\\[\\begin{foo}1\\end{foo}\\]", "\\(\\right)\\)", "\\[1\\end{pmatrix}\\]"]) {
    const [message] = say(bad);
    assert.ok(message, bad);
    assert.doesNotMatch(message, /EOF|KaTeX|position|Expected|\\cr/, `${bad}: ${message}`);
  }
});

test("pasted dollars become delimiters, prices stay", () => {
  assert.equal(
    markdownDollarsToVimtex("roots of $x^2$ and\n$$\ny\n$$\n"),
    "roots of \\(x^2\\) and\n\\[\ny\n\\]\n",
  );
  for (const same of ["costs $5 and $6", "\\$x$", "a $ b $ c", "from $5-$10", "\\(x\\)"]) {
    assert.equal(markdownDollarsToVimtex(same), same);
  }
});

test("the preview moves only when the part is near an edge", () => {
  assert.equal(scrollTopToShow(500, 540, 300, 600, 5000), 300);
  assert.equal(scrollTopToShow(860, 900, 300, 600, 5000), 450);
  assert.equal(scrollTopToShow(310, 340, 300, 600, 5000), 238);
  assert.equal(scrollTopToShow(4000, 4040, 0, 600, 5000), 3800);
  assert.equal(scrollTopToShow(20, 50, 0, 600, 0), 0);
});
