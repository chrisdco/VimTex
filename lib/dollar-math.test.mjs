import assert from "node:assert/strict";
import test from "node:test";
import { prepareChatMathText } from "./chat-math.ts";
import { checkNote } from "./check-steps/derivation.ts";
import { wrapAsOverleafDocument, toMarkdownMathFile } from "./export.ts";
import { computeGhostSuggestion } from "./ghost-text.ts";
import { prepareImportedNote } from "./import-note.ts";
import { equationCommentAt } from "./reading-lines.ts";
import {
  findEquationScope,
  findMathAtCursor,
  parseDraft,
  parseNote,
  renderNoteDiagnostics,
  renderNoteParts,
  renderNoteToHtml,
} from "./render-note.ts";
import { cellMove } from "./tex-cells.ts";

const maths = (segs) =>
  segs
    .filter((s) => s.type === "math")
    .map((s) => (s.display ? `D:${s.content}` : s.content));
const dollars = (text, parse = parseNote) =>
  maths(parse(text).filter((s) => s.dollar));

test("$x$ is inline maths and $$x$$ is display maths", () => {
  const cases = {
    "$x$": ["x"],
    "let $x^2$, $y$ and ($z$).": ["x^2", "y", "z"],
    "$2^n$ $10$ $2ab + 3cd$ $5 + x$": ["2^n", "10", "2ab + 3cd", "5 + x"],
    "a non-$k$ and the $x$s": ["k", "x"],
    "$x$$y$": ["x", "y"],
    "$a\n+ b$": ["a\n+ b"],
    "$x = \\$5$": ["x = \\$5"],
    "$x \\text{ if $y$ is so}$": ["x \\text{ if $y$ is so}"],
    "$$x$$": ["D:x"],
    "so$$ x = 1 $$then": ["D: x = 1 "],
    "$$\nx\n$$\n$$\ny\n$$": ["D:\nx\n", "D:\ny\n"],
    "$$\\begin{aligned} a \\\\[2pt] b \\end{aligned}$$": [
      "D:\\begin{aligned} a \\\\[2pt] b \\end{aligned}",
    ],
    "# The $x$ axis": ["x"],
    "\\section{The $x$ axis}": ["x"],
    "it costs $5 and $x$ is unknown": ["x"],
    "``a $x$'' and ``b $y$''": ["x", "y"],
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.deepEqual(dollars(text), want, text);
    assert.deepEqual(dollars(text, parseDraft), want, `draft: ${text}`);
  }
});

const MONEY = [
  "it costs $5 and $10",
  "$5-$10",
  "$5 - $10",
  "$5–$10",
  "$5/$10",
  "($5) or ($6)",
  "US$",
  "US$ 5 and CA$ 6",
  "US$5 and US$10",
  "$5 each, or 6 US$",
  "$7, CA$",
  "\\$5 and x\\$",
  "$5 and x$",
  "$5, then y$",
  "$20k for z$",
  "$5/month plus t$",
  "$5 a day or t$",
  "$1,000.50 is t$",
  "it is 5$ and 10$",
  "CA$a or b$",
  "$a `b` c$",
  "from $ to $$$",
  "a lone $ here",
  "$ x $",
  "$x $",
  "$x$5",
  "$x\n\ny$",
  "$x\n# y$",
  "$x and the rest of y$",
  "$$",
  "$$ $$",
  "$$$$",
  "% $x$",
  "`$x$` and ``$x$``",
  "```\n$x$\n\n$$y$$\n```",
  "\\text{for $x$}",
];

test("money, code, comments and lone dollars stay text", () => {
  for (const text of MONEY) {
    assert.deepEqual(dollars(text), [], text);
    assert.deepEqual(dollars(text, parseDraft), [], `draft: ${text}`);
  }
});

test("prices are drawn as they were typed, with no error", () => {
  for (const text of MONEY.slice(0, MONEY.indexOf("% $x$"))) {
    const html = renderNoteToHtml(text);
    assert.ok(!html.includes("katex"), text);
    assert.deepEqual(renderNoteDiagnostics(text), [], text);
  }
  assert.equal(renderNoteToHtml("$5-$10 or $3.50"), "<p>$5-$10 or $3.50</p>");
});

test("\\( \\) and \\[ \\] read as before, whatever dollars are near", () => {
  const cases = {
    "\\(a\\) and \\[b\\]": ["a", "D:b"],
    "\\(\\text{if $x$}\\)": ["\\text{if $x$}"],
    "\\[ $a$ \\]": ["D: $a$ "],
    "$5 for \\(x\\) or y$": ["x"],
    "$a \\(b\\) c$": ["b"],
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.deepEqual(maths(parseNote(text)), want, text);
    assert.deepEqual(dollars(text), [], text);
  }
});

test("half-typed dollars never take the paragraph or flash an error", () => {
  const rest = " a = b and so on, for $5.\nNext line $y$ here";
  for (const typed of ["$", "$x", "$x^", "$x^2", "$\\frac{1", "$\\frac{1}{2}"]) {
    const text = `Let ${typed}${rest}`;
    const open = parseDraft(text).filter((s) => s.open);
    for (const seg of open) assert.ok(seg.to <= 4 + typed.length, `${typed}: ${seg.content}`);
    assert.deepEqual(renderNoteDiagnostics(text), [], typed);
    assert.ok(dollars(text, parseDraft).includes("y"), typed);
    const html = renderNoteParts(text).map((p) => p.html).join("");
    assert.ok(!html.includes("math-error"), typed);
  }
});

test("half-typed maths is drawn once it is clearly maths", () => {
  assert.deepEqual(dollars("so $x^2 + y", parseDraft), ["x^2 + y"]);
  assert.deepEqual(dollars("so $\\alpha x", parseDraft), ["\\alpha x"]);
  assert.deepEqual(dollars("$$\nx = 1\n+ y", parseDraft), ["D:\nx = 1\n+ y"]);
  assert.deepEqual(dollars("$$x = 1$", parseDraft), ["D:x = 1"]);
  assert.equal(parseDraft("$$x = 1$").at(-1).to, 8);
  assert.deepEqual(dollars("$$\nx = 1\nCosts of it\nmore", parseDraft), ["D:\nx = 1"]);
  assert.deepEqual(dollars("so $x^2 + y"), []);
});

test("a mistake inside closed dollars is still named", () => {
  const [d] = renderNoteDiagnostics("$\\lamda$");
  assert.match(d.message, /\\lamda is not a command/);
  assert.deepEqual([d.from, d.to], [1, 7]);
});

test("the caret finds the equation, dollars and all", () => {
  assert.equal(findMathAtCursor("a $x^2$ b", 4).content, "x^2");
  const { text, body, display } = findEquationScope("a $$x$$ b", 4, 4);
  assert.deepEqual([text, body, display], ["$$x$$", "x", true]);
  assert.equal(findMathAtCursor("a $5 b", 4), null);
});

test("the preview marks up the TeX that the equation copy bar reads", () => {
  assert.match(renderNoteToHtml("$x^2$"), /<p><span class="vt-tex-src" data-tex="x\^2">/);
  assert.match(renderNoteToHtml("$$x$$"), /katex-display-wrap vt-tex-src" data-tex="x"/);
});

test("exports", () => {
  const note = "costs $5, $x^2$ and $$y$$\n";
  assert.ok(wrapAsOverleafDocument(note).includes("costs \\$5, \\(x^2\\) and \\[y\\]"));
  assert.equal(toMarkdownMathFile(note), "costs \\$5, $x^2$ and $$y$$\n");
});

test("imports and chat keep prices", () => {
  const { content, convertedDollarMath } = prepareImportedNote("$5 and $10\n", "a.md");
  assert.deepEqual([content, convertedDollarMath], ["$5 and $10\n", false]);
  assert.equal(prepareImportedNote("$x$ is $5", "a.md").content, "\\(x\\) is $5\n");
  assert.equal(prepareImportedNote("$ x $", "a.tex").content, "\\( x \\)\n");
  assert.equal(prepareChatMathText("$5 and $10, $x$"), "$5 and $10, \\(x\\)");
});

test("the closing dollar is offered after an opener only", () => {
  const at = (doc) => computeGhostSuggestion(doc, doc.length)?.text ?? null;
  assert.equal(at("so $"), "$");
  assert.equal(at("$$"), "$$");
  for (const doc of ["so $x$", "$$x$$", "US$", "5$", "$$a \\\\[2pt] b"]) {
    assert.equal(at(doc), null, doc);
  }
});

test("Tab in a matrix stops at the closing $$", () => {
  assert.equal(cellMove("$$ \\begin{pmatrix} 1 & 2 $$ later", 32, 1), null);
  assert.equal(cellMove("$$ \\begin{pmatrix} 1 & 2 $$", 20, 1).caret, 24);
});

test("a comment beside $$x$$ is found in reading width", () => {
  assert.deepEqual(equationCommentAt("$$ x $$ % why", 0), {
    lineFrom: 0,
    mathFrom: 0,
    mathTo: 7,
    to: 13,
  });
});

test("the step checker reads $$ as it reads \\[", () => {
  const lines = ["y = (x+1)^2", "= x^2 + 3x + 1"];
  const run = (open, close) =>
    JSON.stringify(checkNote(lines.map((l) => open + l + close).join("\n")));
  assert.equal(run("$$", "$$"), run("\\[", "\\]"));
});

test("long and hostile notes are read in one pass", () => {
  const n = 100_000;
  for (const piece of [
    "$", "$a ", "$$ ", "$x$ ", "$5 ", "$$a\n", "` ", "`$", "`` '' ", "$\\text{",
    "$5,,", "$a\n", "$x^2 ", "\\a{$", "```\n", "$a{", "$%", "\\begin{cases}\n",
    "\\begin{cases}\n\\begin{cases}\n\\end{cases}\n",
  ]) {
    const text = piece.repeat(n / piece.length);
    const started = performance.now();
    parseNote(text);
    parseDraft(text);
    const ms = performance.now() - started;
    assert.ok(ms < 1_500, `${JSON.stringify(piece)} took ${Math.round(ms)} ms`);
  }
});
