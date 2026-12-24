import assert from "node:assert/strict";
import test from "node:test";
import { deriveDocumentTitle } from "./document-title.ts";
import { commandsToStars } from "./emphasis-convert.ts";
import { toMarkdownMathFile, wrapAsOverleafDocument } from "./export.ts";
import { prepareImportedNote } from "./import-note.ts";
import { parseInline } from "./chat-answer.ts";
import {
  draftEmphasisIn,
  emphasisIn,
  parseNote,
  renderNoteDiagnostics,
  renderNoteParts,
  renderNoteToHtml,
} from "./render-note.ts";
import { flattenOutline, parseTexOutline } from "./tex-outline.ts";

const words = (note) =>
  emphasisIn(note).map((m) => [m.kind, note.slice(m.bodyFrom, m.bodyTo)]);
const maths = (note) =>
  parseNote(note).flatMap((seg) => (seg.type === "math" ? [seg.content] : []));
const body = (note) =>
  wrapAsOverleafDocument(note).split("\\begin{document}\n")[1].split("\n\\end{document}")[0];
const tex = (text) => prepareImportedNote(text, "a.tex").content;
const md = (text) => prepareImportedNote(text, "a.md").content;

test("stars and commands are bold and italic", () => {
  for (const [note, html] of [
    ["**bold** and *it*.", "<strong>bold</strong> and <em>it</em>."],
    ["***both***", "<em><strong>both</strong></em>"],
    ["***a** b*", "<em><strong>a</strong> b</em>"],
    ["**a *b* c**", "<strong>a <em>b</em> c</strong>"],
    ["\\textbf{a \\emph{b}} \\textit{c}", "<strong>a <em>b</em></strong> <em>c</em>"],
    ["**这是**重点", "<strong>这是</strong>重点"],
    ["in 2019 *Nature* said", "in 2019 <em>Nature</em> said"],
    ["**costs $5** or *so*", "<strong>costs $5</strong> or <em>so</em>"],
    ["\\*not\\* it", "*not* it"],
  ]) {
    assert.equal(renderNoteToHtml(note), `<p>${html}</p>`, note);
  }
  assert.equal(renderNoteToHtml("# A **b**"), "<h1>A <strong>b</strong></h1>");
  assert.equal(renderNoteToHtml("\\section{A \\emph{b}}"), "<h1>A <em>b</em></h1>");
});

test("other stars stay as typed", () => {
  for (const note of [
    "2 * 3 * 4", "a*b*c", "**", "****", "an **unclosed bold", "x^* and y^*",
    "2 ** 3 ** 4", "f(*args, **kwargs)", "* one\n* two", "**a\nb**", "**a\n\nb**",
    "2 *x* 3", "y = *x*", "\\(a *b* c\\)", "$**x**$", "\\[\n**x**\n\\]", "\\frac{*a*}{b}",
    "`**code**`", "```\n**a**\n```", "% **a**", "**a % b**", "\\*\\*a\\*\\*",
    "**Let \\[x\\] be**", "\\textbf{}", "\\textbf{open", "[sketch:abcd12]", "** a **",
  ]) {
    assert.deepEqual(words(note), [], note);
    assert.deepEqual(draftEmphasisIn(note), [], note);
  }
});

test("maths inside and beside bold is still maths", () => {
  for (const [note, expected] of [
    ["**Let \\(x\\) be**", ["x"]],
    ["**$x$**: a", ["x"]],
    ["**so x^2=4** then", ["x^2=4"]],
    ["*n^2*", ["n^2"]],
    ["\\textbf{Let x^2} and $y$", ["x^2", "y"]],
    ["\\emph{a $x$ b}", ["x"]],
    ["x^2 **b** y^2", ["x^2", "y^2"]],
  ]) {
    assert.equal(words(note).length, 1, note);
    assert.deepEqual(maths(note), expected, note);
    assert.deepEqual(renderNoteDiagnostics(note), [], note);
  }
});

test("bold note text is still escaped", () => {
  for (const note of [
    '**<img src=x onerror="alert(1)">**',
    '*<b onclick="x">*',
    "\\textbf{<script>a</script>}",
    '# **"><svg onload=a>**',
  ]) {
    const html = renderNoteToHtml(note);
    assert.match(html, /<(strong|em)>/);
    assert.doesNotMatch(html, /<(img|b |script|svg onload)/);
    assert.match(html, /&lt;/);
  }
});

test("a closed fence below changes the block above it", () => {
  const [before] = renderNoteParts("```\n**a**\n");
  const [after] = renderNoteParts("```\n**a**\n```");
  assert.notEqual(before.key, after.key);
});

test("LaTeX export writes commands, around maths and in headings", () => {
  assert.equal(body("**bold** & *it*"), "\\textbf{bold} \\& \\emph{it}");
  assert.equal(body("\\textbf{a # b} \\emph{c}"), "\\textbf{a \\# b} \\emph{c}");
  assert.equal(body("**Let $x$ be**"), "\\textbf{Let \\(x\\) be}");
  assert.equal(body("# On **\\(x\\) here**"), "\\section*{On \\textbf{\\(x\\) here}}");
  assert.equal(body("a*b \\*c\\* % **d**"), "a*b *c* % **d**");
});

test("Markdown export keeps stars and turns commands into them", () => {
  assert.equal(toMarkdownMathFile("**a \\(x\\)** *b* \\*c\\*\n"), "**a $x$** *b* \\*c\\*\n");
  assert.equal(commandsToStars("\\textbf{a \\emph{b}} \\textit{see}"), "**a *b*** *see*");
  // Stars there would not be read back.
  for (const note of ["x\\textbf{a}y", "\\emph{a }b", "\\(\\textbf{x}\\)", "`\\textbf{x}`"]) {
    assert.equal(commandsToStars(note), note);
  }
});

test("import and export again neither loses nor doubles marks", () => {
  const latex = "\\textbf{a} \\emph{b \\(x\\)} \\textit{c} and *d* **e** *f **g* h**";
  assert.equal(body(tex(latex)), latex);
  assert.deepEqual(words(tex("*d* **e** *f **g* h**")), []);
  const markdown = "**a** *b* ***c*** \\*d\\* $x$ 2 * 3\n";
  assert.equal(toMarkdownMathFile(md(markdown)), markdown);
  const note = "**a \\(x\\)** and *b* ***c d***\n";
  assert.equal(renderNoteToHtml(tex(wrapAsOverleafDocument(note))), renderNoteToHtml(note));
  assert.equal(md(toMarkdownMathFile(note)), note);
  assert.equal(prepareImportedNote("*a b*", "a.tex").convertedDollarMath, false);
});

test("random notes keep their marks through every export", () => {
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const bits = ["*", "**", "***", " ", " ", "word", "x", "2", "\\(y\\)", "\\textbf{", "\\emph{", "}", "(", ")", ".", "\n", "`", "%", "\\*", "x^2", "$z$", "{", "="];
  for (let n = 0; n < 6_000; n += 1) {
    const note = Array.from({ length: 1 + next(14) }, () => bits[next(bits.length)]).join("");
    const html = renderNoteToHtml(note);
    const open = [];
    for (const [, slash, tag] of html.matchAll(/<(\/?)(strong|em|p|h1)(?: [^>]*)?>/g)) {
      if (slash) assert.equal(open.pop(), tag, note);
      else open.push(tag);
    }
    assert.deepEqual(open, [], note);
    const plain = (text) => emphasisIn(text).map((m) => m.kind);
    assert.deepEqual(plain(commandsToStars(note)), plain(note), JSON.stringify(note));
    const joined = parseNote(note).map((seg) => note.slice(seg.from, seg.to)).join("");
    if (!note.includes("%")) assert.equal(joined, note);
  }
});

test("titles and the outline show the words, not the marks", () => {
  assert.equal(deriveDocumentTitle("**Group** theory"), "Group theory");
  assert.equal(deriveDocumentTitle("\\textbf{Group} theory"), "Group theory");
  const [node] = flattenOutline(parseTexOutline("# On *finite* **groups**"));
  assert.equal(node.title, "On finite groups");
});

test("chat answers still draw the commands", () => {
  assert.deepEqual(parseInline("\\textbf{a} \\emph{b}"), [
    { kind: "strong", children: [{ kind: "text", text: "a" }] },
    { kind: "text", text: " " },
    { kind: "em", children: [{ kind: "text", text: "b" }] },
  ]);
});

test("a long line of odd stars is read in one go", () => {
  for (const bit of ["*a ", "**a ", "***a** ", "a* ", "\\textbf{", "\\emph{*a ", "*a* 1 "]) {
    const note = bit.repeat(20_000);
    const started = performance.now();
    emphasisIn(note);
    assert.ok(performance.now() - started < 1_500, bit);
  }
});

test("Markdown export writes out team macros and turns commands into stars", () => {
  const macros = new Map([["RR", { name: "RR", args: 0, body: "\\mathbb{R}" }]]);
  assert.equal(
    toMarkdownMathFile("\\textbf{Let} \\(x \\in \\RR\\)", macros),
    "**Let** $x \\in \\mathbb{R}$\n",
  );
});
