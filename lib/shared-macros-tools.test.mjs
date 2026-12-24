/** Shared macros in the tools that read an equation, not only draw it. */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { checkNote } from "./check-steps/derivation.ts";
import { toMarkdownMathFile, wrapAsOverleafDocument } from "./export.ts";
import { readGraph } from "./graph.ts";
import { findDerivations } from "./play-steps/find.ts";
import { MARK_COLOR, markChange, sayMaths } from "./play-steps/line.ts";
import { buildQuestions, pickRound, questionHtml } from "./recall.ts";
import { renderMathToHtml } from "./render-note.ts";
import { setTeamMacros, withSharedMacros } from "./shared-macros.ts";

const SQ = { name: "sq", args: 1, body: "{#1}^2" };
const NORM = { name: "norm", args: 1, body: "\\left\\lVert #1 \\right\\rVert" };
afterEach(() => setTeamMacros([]));

test("an equation is written out only when it uses a shared macro", () => {
  assert.equal(withSharedMacros("\\sq{x}"), "\\sq{x}");
  setTeamMacros([SQ]);
  assert.equal(withSharedMacros("\\sq{x} + \\alpha"), "{x}^2 + \\alpha");
  assert.equal(withSharedMacros("a  + b"), "a  + b");
  const own = "\\newcommand{\\sq}[1]{#1^3}\\sq{x}";
  assert.equal(withSharedMacros(own), own, "what an equation defines itself wins");
  setTeamMacros([{ name: "loop", args: 0, body: "\\loop\\loop" }]);
  assert.equal(withSharedMacros("\\loop"), "\\loop");
});

test("a function written with a team macro can be graphed", () => {
  assert.equal(readGraph(withSharedMacros("y = \\sq{x} - 1")), null);
  setTeamMacros([SQ]);
  assert.equal(readGraph(withSharedMacros("y = \\sq{x} - 1"))?.x, "x");
});

test("played steps mark what is new inside a team macro, and still draw", () => {
  setTeamMacros([NORM, SQ]);
  const note = "\\[ \\begin{aligned} y &= \\norm{a} + \\sq{x} \\\\ y &= \\norm{b} + \\sq{x} \\end{aligned} \\]";
  const [{ steps }] = findDerivations(note);
  const marked = markChange(steps[0].tex, steps[1].tex);
  assert.ok(marked.includes(MARK_COLOR));
  assert.ok(!marked.includes("\\norm"), marked);
  assert.equal(renderMathToHtml(marked, true).error, undefined);
  assert.equal(sayMaths(findDerivations("\\[\\sq{x} = 4\\]\n\\[x = 2\\]")[0].steps[0].tex), "x squared equals 4");
});

test("steps are checked by what a team macro stands for", () => {
  const note = "\\[ \\begin{aligned} y &= \\sq{x} \\\\ &= x x \\end{aligned} \\]";
  assert.deepEqual(checkNote(note).map((m) => m.result), ["unknown"]);
  setTeamMacros([SQ]);
  assert.deepEqual(checkNote(note).map((m) => m.result), ["holds"]);
  // Another team's macro of that name means something else.
  setTeamMacros([{ ...SQ, body: "2 #1" }]);
  assert.deepEqual(checkNote(note).map((m) => m.result), ["differs"]);
});

test("a question with a team macro is asked, with dollars too", () => {
  const note = "## Triangle inequality\n\n$$\\norm{x+y} \\le \\norm{x} + \\norm{y}$$\n";
  assert.equal(pickRound(buildQuestions(note), new Set()).length, 0);
  setTeamMacros([NORM]);
  const [question] = pickRound(buildQuestions(note), new Set());
  assert.doesNotMatch(questionHtml(question.answer), /math-error/);
});

test("one note with a macro, dollars and a sketch exports with all three", () => {
  setTeamMacros([SQ]);
  const note = "Let $\\sq{x}$.\n[sketch:ab12]\n";
  const strokes = (id) => (id === "ab12" ? [{ c: 1, p: [1, 1, 9, 9] }] : []);
  const md = toMarkdownMathFile(note, undefined, strokes);
  assert.match(md, /^Let \$\{x\}\^2\$\.\n!\[Sketch\]\(data:image/);
  const tex = wrapAsOverleafDocument(note);
  assert.match(tex, /\\newcommand\{\\sq\}\[1\]/);
  assert.match(tex, /\\\(\\sq\{x\}\\\)\.\n% A sketch was here/);
});
