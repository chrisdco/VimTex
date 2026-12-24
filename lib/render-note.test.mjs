import assert from "node:assert/strict";
import test from "node:test";
import {
  findEquationScope,
  parseDraft,
  parseNote,
  renderNoteBlocks,
  renderNoteDiagnostics,
  renderNoteToHtml,
} from "./render-note.ts";

function mathContents(text) {
  return parseNote(text)
    .filter((seg) => seg.type === "math")
    .map((seg) => seg.content);
}

test("bare numeric superscripts render without delimiters", () => {
  assert.deepEqual(mathContents("2^5"), ["2^5"]);
  assert.deepEqual(mathContents("10^{20}"), ["10^{20}"]);
});

test("bare variables with superscripts render", () => {
  assert.deepEqual(mathContents("x^2 + y^2"), ["x^2 + y^2"]);
});

test("plain integers in prose stay text", () => {
  assert.deepEqual(mathContents("chapter 42"), []);
});

test("TeX commands still auto-detect", () => {
  assert.deepEqual(mathContents("hi \\frac{1}{2} there"), ["\\frac{1}{2}"]);
});

test("the space after undelimited math stays in the sentence", () => {
  for (const [note, math, after] of [
    ["up to 2^5 connections", "2^5", " connections"],
    ["write \\sqrt{x^2 + y^2} in the text", "\\sqrt{x^2 + y^2}", " in the text"],
    ["so x=2  here", "x=2", "  here"],
    ["a space command \\frac{a}{b}\\, then", "\\frac{a}{b}\\,", " then"],
  ]) {
    const segments = parseNote(note);
    const at = segments.findIndex((seg) => seg.type === "math");
    assert.equal(segments[at].content, math);
    assert.equal(segments[at + 1].content, after);
    assert.equal(segments.map((seg) => seg.content).join(""), note);
  }
  assert.match(renderNoteToHtml("up to 2^5 connections"), /<\/span> connections<\/p>$/);
});

test("sectioning and todo macros stay text (not KaTeX diagnostics)", () => {
  const text =
    "\\section{Intro}\n\\todo{fill this}\n\\subsection{A}\nSome \\frac{1}{2} math";
  assert.deepEqual(mathContents(text), ["\\frac{1}{2}"]);
  assert.equal(renderNoteDiagnostics(text).length, 0);
});


test("percent line comments are stripped from text but keep math", () => {
  const segments = parseNote("2^5 % inline note\n\\frac{1}{2} % trailing");
  const text = segments
    .filter((seg) => seg.type === "text")
    .map((seg) => seg.content)
    .join("|");
  assert.equal(text, " |\n| ");
  assert.deepEqual(
    segments
      .filter((seg) => seg.type === "math")
      .map((seg) => seg.content),
    ["2^5", "\\frac{1}{2}"],
  );
});

test("percent inside explicit math is preserved", () => {
  const segments = parseNote("\\[50\\%\\]");
  const math = segments.find((seg) => seg.type === "math");
  assert.ok(math);
  assert.equal(math.content, "50\\%");
});

test("findEquationScope finds display math under a collapsed caret", () => {
  const note = "Before\n\\[a+b\\]\nAfter";
  const from = note.indexOf("a");
  const scope = findEquationScope(note, from, from);
  assert.ok(scope);
  assert.equal(scope.body, "a+b");
  assert.equal(scope.display, true);
  assert.equal(scope.text, "\\[a+b\\]");
});

test("findEquationScope finds inline math under caret", () => {
  const note = "See \\(x^2\\) here";
  const from = note.indexOf("x");
  const scope = findEquationScope(note, from, from);
  assert.ok(scope);
  assert.equal(scope.body, "x^2");
  assert.equal(scope.display, false);
});

test("findEquationScope uses the math that fully contains the selection", () => {
  const note = "\\[a+b+c\\]";
  const start = note.indexOf("a");
  const end = note.indexOf("b") + 1;
  const scope = findEquationScope(note, start, end);
  assert.ok(scope);
  assert.equal(scope.body, "a+b+c");
});

test("findEquationScope returns null when caret is outside math", () => {
  const note = "plain \\[a\\] text";
  const from = note.indexOf("plain");
  assert.equal(findEquationScope(note, from, from), null);
});

test("findEquationScope returns null when selection spans two equations", () => {
  const note = "\\(a\\) and \\(b\\)";
  const start = note.indexOf("a");
  const end = note.indexOf("b") + 1;
  assert.equal(findEquationScope(note, start, end), null);
});

test("spacing commands and differentials stay inside one equation", () => {
  assert.deepEqual(mathContents("\\int_0^1 x^2 \\, dx = \\frac{1}{3}"), [
    "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
  ]);
});

test("words that start with d end the equation", () => {
  assert.deepEqual(mathContents("x^2 do this"), ["x^2"]);
});

test("an escaped percent is text, not a comment", () => {
  assert.equal(renderNoteToHtml("50\\% done % hidden"), "<p>50% done </p>");
});

test("headings render from markdown and LaTeX, prose hashes don't", () => {
  assert.deepEqual(renderNoteBlocks("# Title\nbody\n\\subsection{Next}\n#nope"), [
    "<h1>Title</h1>",
    "<p>body</p>",
    "<h2>Next</h2>",
    "<p>#nope</p>",
  ]);
});

test("heading text stays escaped", () => {
  assert.deepEqual(renderNoteBlocks("# <b>hi</b>"), [
    "<h1>&lt;b&gt;hi&lt;/b&gt;</h1>",
  ]);
});

test("an edit leaves the other preview blocks identical", () => {
  const before = renderNoteBlocks("one\n\n\\[x^2\\]\n\ntwo");
  const after = renderNoteBlocks("one\n\n\\[x^2\\]\n\ntwo!");
  assert.deepEqual(after.slice(0, -1), before.slice(0, -1));
  assert.notEqual(after.at(-1), before.at(-1));
});

test("thousands of unclosed delimiters or braces do not hang the parser", () => {
  const started = performance.now();
  parseNote("\\( ".repeat(20_000));
  parseNote("\\[ ".repeat(20_000));
  parseNote("1 ".repeat(20_000));
  parseNote("a^{ ".repeat(8_000));
  // Quadratic scanning took minutes here; linear takes milliseconds.
  assert.ok(performance.now() - started < 5_000);
});

test("a TeX command after a run of plain numbers is still math", () => {
  assert.deepEqual(mathContents("1 2 3 \\alpha"), ["\\alpha"]);
});

test("delimited math inside a % comment stays hidden", () => {
  const html = (note) => renderNoteToHtml(note);
  assert.deepEqual(mathContents("a % see \\( x \\) and \\[ y \\]"), []);
  assert.doesNotMatch(html("a % see \\( x \\) here"), /see|here|katex/);
  // A comment on a line with bare math, and one after delimited math.
  assert.deepEqual(mathContents("2^5 % was \\( 2^4 \\)"), ["2^5"]);
  assert.deepEqual(mathContents("\\( a \\) % not \\( b \\)"), [" a "]);
  // An opener in a comment must not swallow the next line.
  assert.deepEqual(mathContents("% todo \\(\nkeep \\( z \\)"), [" z "]);
  assert.match(html("% todo \\(\nkeep \\( z \\)"), /keep/);
  // `%` in a link starts a comment too, as the editor colours it.
  assert.deepEqual(mathContents("https://a.b/c%20d \\( x \\)"), []);
});

test("an escaped or in-math percent does not start a comment", () => {
  assert.deepEqual(mathContents("50\\% of \\( x \\)"), [" x "]);
  assert.deepEqual(mathContents("\\( \\text{50% off} \\) and \\( y \\)"), [
    " \\text{50% off} ",
    " y ",
  ]);
  // `\\\\` is an escaped backslash, so the % after it is a comment.
  assert.deepEqual(mathContents("a \\\\% \\( x \\)"), []);
});

test("a whole environment needs nothing around it", () => {
  const rows = "\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}";
  assert.deepEqual(mathContents(`Text\n${rows}\nmore`), [rows]);
  assert.ok(renderNoteToHtml(rows).includes("katex-display"));
  const nested = "\\begin{cases} \\begin{cases} 1 \\end{cases} \\end{cases}";
  assert.deepEqual(mathContents(nested), [nested]);
  // With its own delimiters it is still one equation.
  assert.deepEqual(mathContents(`\\[${rows}\\]`), [rows]);
  assert.deepEqual(mathContents(`% ${rows.replaceAll("\n", " ")}`), []);
});

test("every equation that is wrong gets its own line and column", () => {
  const note = "a \\(\\nope\\)\n\n\\(\\nope\\) b \\(\\nope\\)\n\\[\n\\nope\n\\]";
  assert.deepEqual(
    renderNoteDiagnostics(note).map(({ line, column }) => [line, column]),
    [[1, 5], [3, 3], [3, 15], [4, 3]],
  );
});

test("a note reads the same whether or not its draft was read first", () => {
  const notes = ["x \\(a", "\\[\n\\]\n", "$$\nx", "\\(a\\) and `$x$` $y$", "\\[ \\]"];
  for (const note of notes) {
    parseNote("");
    const fresh = parseNote(note);
    parseNote("");
    parseDraft(note);
    assert.deepEqual(parseNote(note), fresh);
  }
});
