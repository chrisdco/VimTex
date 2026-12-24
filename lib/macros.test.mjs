import assert from "node:assert/strict";
import test from "node:test";
import { toMarkdownMathFile, wrapAsOverleafDocument } from "./export.ts";
import {
  expandMacros,
  macroProblem,
  macroSet,
  macroSetProblem,
  macrosInNote,
  macrosUsed,
  readDefinitions,
  withoutMacroBlock,
  writeMacrosEdit,
} from "./macros.ts";
import { equationsOf, renderMathToHtml, renderTexDraft, renderNoteBlocks, renderNoteDiagnostics } from "./render-note.ts";
import { planNoteMacros, readNoteMacros, setTeamMacros } from "./shared-macros.ts";

const m = (name, args, body) => ({ name, args, body });
const LAB = [
  m("R", 0, "\\mathbb{R}"),
  m("norm", 1, "\\left\\lVert #1\\right\\rVert"),
  m("ip", 2, "\\langle #1,#2\\rangle"),
  m("eps", 0, "\\varepsilon"),
  m("vec", 1, "\\mathbf{#1}"),
  m("ball", 1, "\\{x\\in\\R:\\norm{x}<#1\\}"),
];
const lab = macroSet(LAB);
test.afterEach(() => {
  setTeamMacros([]);
  readNoteMacros("");
});

test("reads the usual ways to define a macro", () => {
  const { macros, skipped } = readDefinitions(`
% our notation
\\newcommand{\\R}{\\mathbb{R}}  % the reals
\\newcommand\\norm[1]{\\lVert #1 \\rVert}
\\renewcommand*{\\vec}[1]{\\mathbf{#1}} \\providecommand{\\eps}{\\varepsilon}
\\def\\ip#1#2{\\langle #1, #2 \\rangle}
\\DeclareMathOperator{\\tr}{tr}
\\DeclareMathOperator*{\\argmin}{arg\\,min}
\\newcommand{\\long}{a
  + b}`);
  assert.deepEqual(skipped.map((s) => s.why), ["\\long is part of LaTeX itself. Pick another name."]);
  assert.deepEqual(
    macros.map((x) => [x.name, x.args, x.body, x.note]),
    [
      ["R", 0, "\\mathbb{R}", "the reals"],
      ["norm", 1, "\\lVert #1 \\rVert", ""],
      ["vec", 1, "\\mathbf{#1}", ""],
      ["eps", 0, "\\varepsilon", ""],
      ["ip", 2, "\\langle #1, #2 \\rangle", ""],
      ["tr", 0, "\\operatorname{tr}", ""],
      ["argmin", 0, "\\operatorname*{arg\\,min}", ""],
    ],
  );
});

test("says which pasted lines it left out, and why", () => {
  const { macros, skipped } = readDefinitions(
    [
      "\\usepackage{amsmath}",
      "\\newcommand{\\a}[1][x]{#1}",
      "\\def\\b(#1){#1}",
      "\\newcommand{\\c}{\\frac{1}{2}",
      "\\newcommand{\\d}[1]{#2}",
      "\\newcommand{\\ok}{1}",
    ].join("\n"),
  );
  // \c has no closing brace; the lines after it must still be read.
  assert.deepEqual(macros.map((x) => x.name), ["ok"]);
  assert.deepEqual(skipped.map((s) => s.line), [1, 2, 3, 4, 5]);
  assert.match(skipped[1].why, /default value/);
  assert.match(skipped[3].why, /closing/);
  assert.match(skipped[4].why, /#2/);
});

test("refuses definitions that can't work", () => {
  for (const bad of [
    m("a1", 0, "x"),
    m("frac2", 0, "x"),
    m("begin", 0, "x"),
    m("section", 1, "#1"),
    m("a", 10, "x"),
    m("a", 0, " "),
    m("a", 0, "#1"),
    m("a", 1, "#2"),
    m("a", 1, "##1"),
    m("a", 0, "{x"),
    m("a", 0, "x}"),
    m("a", 0, "x\\"),
    m("a", 0, "50%"),
    m("a", 0, "$x$"),
    m("a", 0, "\\(x\\)"),
    m("a", 0, "\\def\\b{x}"),
    m("a", 0, "x".repeat(501)),
    m("a", 0, "x\ny"),
  ]) {
    assert.ok(macroProblem(bad), JSON.stringify(bad));
  }
  for (const good of LAB) assert.equal(macroProblem(good), null, good.name);
});

test("refuses macros that never end or grow too long", () => {
  const self = macroSet([m("a", 1, "\\a{#1}")]);
  assert.match(macroSetProblem("a", self), /uses itself/);
  const two = macroSet([m("a", 0, "\\b"), m("b", 0, "\\a")]);
  assert.match(macroSetProblem("a", two), /\\a, \\b, \\a/);
  const names = [..."abcdefghijkl"];
  const grows = macroSet(names.map((n, i) => m(n, 0, names[i + 1] ? `\\${names[i + 1]}`.repeat(4) : "xxxx")));
  assert.match(macroSetProblem("a", grows), /too long/);
  for (const macro of LAB) assert.equal(macroSetProblem(macro.name, lab), null);
});

test("writes macros out so that the maths stays the same", () => {
  assert.equal(expandMacros("x\\in\\R^n", lab), "x\\in\\mathbb{R}^n");
  assert.equal(expandMacros("\\ip{\\eps}{y}", lab), "\\langle \\varepsilon,y\\rangle");
  assert.equal(expandMacros("a\\cdot\\bare", macroSet([m("bare", 0, "x")])), "a\\cdot x");
  assert.equal(expandMacros("\\half2", macroSet([m("half", 1, "\\pi#1")])), "\\pi2");
  assert.equal(expandMacros("\\half x", macroSet([m("half", 1, "\\pi#1")])), "\\pi x");
  assert.equal(expandMacros("e^\\norm{x}", lab), "e^{\\left\\lVert x\\right\\rVert}");
  assert.equal(expandMacros("\\norm", lab), "\\norm");
  assert.equal(expandMacros("\\a", macroSet([m("a", 0, "\\a\\a")])), null);
});

test("a shared macro renders like the same definition in the equation", () => {
  assert.ok(renderMathToHtml("\\ball{2}", true).error);
  setTeamMacros(LAB);
  const { html, error } = renderMathToHtml("\\ball{2}", true);
  assert.equal(error, undefined);
  assert.match(html, /mathbb|ℝ/);
  setTeamMacros([]);
  assert.ok(renderMathToHtml("\\ball{2}", true).error);
});

test("a definition in the equation wins, then the note, then the team", () => {
  setTeamMacros([m("norm", 1, "TEAM#1")]);
  assert.match(renderMathToHtml("\\newcommand{\\norm}[1]{OWN#1}\\norm{x}", false).html, />O</);
  const edit = writeMacrosEdit("\\norm{x}", [m("norm", 1, "|#1|")]);
  const note = `\\norm{x}${edit.insert}`;
  readNoteMacros(note);
  assert.doesNotMatch(renderNoteBlocks(note).join(""), />T</);
});

test("hundreds of everyday uses never hit the page limit", () => {
  setTeamMacros(LAB);
  let note = "";
  for (let i = 0; i < 1500; i += 1) note += `\\(\\norm{x_{${i}}}\\in\\R\\)\n`;
  assert.deepEqual(renderNoteDiagnostics(note), []);
});

test("definitions written into a note reach people without the team", () => {
  setTeamMacros(LAB);
  const note = "# Balls\n\n\\ball{2}\n";
  const plan = planNoteMacros(() => equationsOf(note));
  assert.deepEqual(plan.names, ["ball", "norm", "R"]);
  assert.equal(plan.update, false);
  const edit = writeMacrosEdit(note, plan.macros);
  const carried = note.slice(0, edit.from) + edit.insert + note.slice(edit.to);
  assert.deepEqual(macrosInNote(carried).map((x) => x.name), ["ball", "norm", "R"]);
  // Comments: the preview shows the same as before.
  assert.deepEqual(renderNoteBlocks(carried), renderNoteBlocks(note));
  assert.equal(withoutMacroBlock(carried).trim(), note.trim());

  setTeamMacros([]);
  readNoteMacros(carried);
  assert.deepEqual(renderNoteDiagnostics(carried), []);

  // The team changes \norm: the note keeps its own until someone updates it.
  setTeamMacros(LAB.map((x) => (x.name === "norm" ? m("norm", 1, "|#1|") : x)));
  assert.match(toMarkdownMathFile(carried), /lVert/);
  const next = planNoteMacros(() => equationsOf(carried));
  assert.deepEqual([next.names, next.update], [["norm"], true]);
  const again = writeMacrosEdit(carried, next.macros);
  assert.equal(again.from, carried.indexOf("% Macros used"));
});

test(".tex carries the macros the note uses, and only those", () => {
  const tex = wrapAsOverleafDocument("The ball \\ball{2}\n", lab);
  const [preamble, body] = tex.split("\\begin{document}");
  assert.match(preamble, /\\newcommand\{\\ball\}\[1\]\{/);
  assert.match(preamble, /\\newcommand\{\\norm\}\[1\]\{/);
  // KaTeX knows \R and LaTeX may not; this form works either way.
  assert.match(preamble, /\\providecommand\{\\R\}\{\}\\renewcommand\{\\R\}\{\\mathbb\{R\}\}/);
  assert.doesNotMatch(preamble, /\\ip/);
  assert.match(body, /\\ball\{2\}/);
  const whole = "\\documentclass{article}\n\\begin{document}\n\\(\\norm{x}\\)\n\\end{document}\n";
  assert.match(wrapAsOverleafDocument(whole, lab), /\\norm\}\[1\].*\n\\begin\{document\}/);
  assert.equal(wrapAsOverleafDocument("\\(x\\)", lab), wrapAsOverleafDocument("\\(x\\)", new Map()));
});

test("Markdown writes macros out, because other apps don't know them", () => {
  const md = toMarkdownMathFile("Let \\(x\\in\\R\\) and \\norm{x} be small, \\(y\\).\n", lab);
  assert.equal(
    md,
    "Let $x\\in\\mathbb{R}$ and $\\left\\lVert x\\right\\rVert$ be small, $y$.\n",
  );
});

test("finds macros used by macros", () => {
  assert.deepEqual(macrosUsed(["\\ball{1}"], lab).map((x) => x.name), ["ball", "norm", "R"]);
});

// Last: it uses up the page's time for costly macros.
test("shared macros keep the limits on what one equation, and one page, may cost", { timeout: 20_000 }, () => {
  setTeamMacros([m("a", 1, "\\a{#1#1}"), m("d", 1, "#1#1#1")]);
  assert.ok(renderMathToHtml("\\a{x}", true).error);
  let note = "";
  for (let i = 0; i < 2000; i += 1) note += `\\(\\d{\\d{\\d{\\d{\\d{\\d{x_{${i}}}}}}}}\\)\n`;
  const started = performance.now();
  renderNoteBlocks(note);
  assert.ok(performance.now() - started < 6_000);
});

test("a half-typed equation can use a team macro", () => {
  setTeamMacros([{ name: "Reals", args: 0, body: "\\mathbb{R}" }]);
  try {
    const html = renderTexDraft("x \\in \\Reals^{n", true);
    assert.match(html ?? "", /mathbb/);
  } finally {
    setTeamMacros([]);
  }
});
