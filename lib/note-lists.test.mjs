import assert from "node:assert/strict";
import test from "node:test";
import { toMarkdownMathFile, wrapAsOverleafDocument } from "./export.ts";
import { prepareImportedNote } from "./import-note.ts";
import { parseNote, renderNoteToHtml } from "./render-note.ts";

const body = (note) =>
  wrapAsOverleafDocument(note).split("\\begin{document}\n")[1].split("\n\\end{document}")[0];

test("lines that start with - or 1. are lists", () => {
  for (const [note, html] of [
    ["- a\n- **b**\n  more\n\nend", "<ul><li>a</li><li><strong>b</strong><br />more</li></ul><p>end</p>"],
    ["so:\n1. a\n2. b", "<p>so:</p><ol><li>a</li><li>b</li></ol>"],
    ["3. a", '<ol start="3"><li>a</li></ol>'],
    ["- <b>", "<ul><li>&lt;b&gt;</li></ul>"],
  ]) {
    assert.equal(renderNoteToHtml(note), html, note);
  }
});

test("other lines stay as typed", () => {
  for (const note of [
    "the answer is\n42. Then", "- ", "-a", "- - -", "1.5 kg", "2019. a", "  - a",
    "```\n- a\n```", "a - b", "\\[\n- a\n\\]",
  ]) {
    assert.doesNotMatch(renderNoteToHtml(note), /<li>/, note);
  }
});

test("an item's number is not part of its equation", () => {
  const maths = parseNote("1. x^2 = 4\n2. 3 + 4").filter((seg) => seg.type === "math");
  assert.deepEqual(maths.map((seg) => seg.content), ["x^2 = 4", "3 + 4"]);
});

test("lists survive LaTeX and Markdown files", () => {
  const note = "Two:\n- a \\(x\\)\n- [b] c\n  more\n\n3. d\n4. e\nend\n";
  const latex = body(note);
  assert.equal(
    latex,
    "Two:\n\\begin{itemize}\n\\item a \\(x\\)\n\\item {[}b] c\n  more\n\\end{itemize}\n\n" +
      "\\begin{enumerate}\n\\setcounter{enumi}{2}\n\\item d\n\\item e\n\\end{enumerate}\nend",
  );
  assert.equal(prepareImportedNote(latex, "a.tex").content, note);
  assert.equal(toMarkdownMathFile("- a\n1. b\n"), "- a\n1. b\n");
  // Nested lists and labels have no simple form, so they stay LaTeX.
  for (const kept of [
    "\\begin{itemize}\n\\item a\n\\begin{itemize}\n\\item b\n\\end{itemize}\n\\end{itemize}\n",
    "\\begin{itemize}\n\\item[x] a\n\\end{itemize}\n",
  ]) {
    assert.equal(prepareImportedNote(kept, "a.tex").content, kept);
  }
});
