import assert from "node:assert/strict";
import { test } from "node:test";
import {
  askAgain,
  buildQuestions,
  findSource,
  pickRound,
  questionHtml,
  ROUND_SIZE,
} from "./recall.ts";
import { STARTER_NOTE } from "./starter-content.ts";

const brief = (note) => buildQuestions(note).map((q) => [q.ask, q.prompt, q.answer]);
const none = (note) => assert.deepEqual(brief(note), []);

test("definitions ask for the meaning of the term", () => {
  for (const [note, term, answer] of [
    ["Definition (Group). A set with one operation.", "Group", "A set with one operation."],
    ["Definition 2.1. A group is a set with one operation.", "group", "A group is a set with one operation."],
    ["**Eigenvalue**: a number \\(\\lambda\\) with \\(Av = \\lambda v\\).", "Eigenvalue", "a number \\(\\lambda\\) with \\(Av = \\lambda v\\)."],
    ["\\textbf{Kernel:} everything sent to zero.", "Kernel", "everything sent to zero."],
    ["A **basis** is a spanning set with nothing spare.", "basis", "a spanning set with nothing spare."],
  ]) {
    const [question] = brief(note);
    assert.deepEqual(question?.slice(0, 2), ["What does this mean?", term], note);
    if (!note.startsWith("A **")) assert.equal(question[2], answer);
    else assert.match(question[2], /a spanning set/);
  }
  const [called] = brief("A map with \\(f(x+y)=f(x)+f(y)\\) is called **additive**.");
  assert.equal(called[1], "additive");
  assert.doesNotMatch(called[2], /\*\*/);
});

test("theorems ask what they say, or how they finish", () => {
  const note = [
    "Theorem 2 (Pythagoras). In a right triangle",
    "\\[ a^2 + b^2 = c^2 \\]",
    "Proof. Draw it.",
    "",
    "**Theorem 3.** If \\(f\\) is differentiable, then \\(f\\) is continuous.",
  ].join("\n");
  const [first, second, ...rest] = brief(note);
  assert.deepEqual(first.slice(0, 2), ["What does it say?", "Theorem 2 (Pythagoras)"]);
  assert.match(first[2], /a\^2 \+ b\^2/);
  assert.doesNotMatch(first[2], /Proof/);
  assert.deepEqual(second.slice(0, 2), ["Finish Theorem 3", "If \\(f\\) is differentiable, then …"]);
  assert.deepEqual(rest, []);
});

test("an equation is asked for by the sentence or heading above it", () => {
  assert.deepEqual(brief("Waves are fun. The speed of a wave is:\n\n\\[ v = f\\lambda \\]"), [
    ["Write the equation", "The speed of a wave is", "\\[ v = f\\lambda \\]"],
  ]);
  assert.deepEqual(brief("# Quadratic formula\nSo we have:\n\\[ x = 1 \\]"), [
    ["Write the equation", "Quadratic formula", "\\[ x = 1 \\]"],
  ]);
  const [q] = buildQuestions("# Waves\nThe speed of a wave is\n\\[ v = f\\lambda \\]");
  assert.equal(q.section, "Waves");
});

test("a long derivation asks for the next line", () => {
  const separate = "# Expand\n\\[ y = (x+1)^2 \\]\n\\[ = x^2 + 2x + 1 \\]\n\\[ = x(x+2) + 1 \\]";
  const [q, ...rest] = buildQuestions(separate);
  assert.equal(q.ask, "What is the next line?");
  assert.match(q.prompt, /x\^2 \+ 2x \+ 1/);
  assert.doesNotMatch(q.prompt, /x\(x\+2\)/);
  assert.match(q.answer, /x\(x\+2\)/);
  assert.equal(rest.length, 0);
  assert.equal(brief("\\[\\begin{aligned} 2x+3 &= 7 \\\\ 2x &= 4 \\\\ x &= 2 \\end{aligned}\\]").length, 1);
});

test("nothing sensible to ask means no question", () => {
  none("");
  none(STARTER_NOTE);
  none("Just some words about the exam on Tuesday.");
  none("So we get\n\\[ x = 2 \\]");
  none("# Lecture 3\n\\[ x = 2 \\]");
  none("\\[ a = b \\]");
  none("**Note:** the exam is on Tuesday at nine.");
  none("Remember that **every** term counts here.");
  none("Theorem 4. This one is hard.");
  none("The area of a circle is\n\\[ A = \\pi r^2");
  none("% The area of a circle is\n\\[ A = \\pi r^2 \\]");
  // A list of laws is not a derivation.
  const laws = "\\[\\begin{aligned} \\nabla\\cdot E &= 0 \\\\ \\nabla\\cdot B &= 0 \\\\ \\nabla\\times E &= 1 \\end{aligned}\\]";
  none(laws);
  assert.deepEqual(brief(`# Maxwell's equations\n${laws}`)[0].slice(0, 2), ["Write the equation", "Maxwell's equations"]);
});

test("the words above an equation must ask for it, whole, and not hold the answer", () => {
  // Real lecture notes that once made questions nobody could answer.
  none("The kinetic energy of a body is \\(\\frac12 mv^2\\), that is\n\\[ K = \\frac{1}{2}mv^2 \\]");
  none("Horizontal and vertical motion are independent.\n\\[ x = v_0 t \\]");
  none("Proof. Apply Rolle's theorem to\n\\[ g(x) = f(x) - x \\]");
  none("\\[ (x-1)(x-3) = 0 \\]\nso the eigenvalues are\n\\[ x = 1, 3 \\]");
  assert.equal(
    brief("Markov's inequality. For \\(a > 0\\),\n\\[ P(X \\ge a) \\le \\frac{E[X]}{a} \\]")[0][1],
    "Markov's inequality. For \\(a > 0\\)",
  );
  assert.equal(
    brief("\\begin{theorem}[Bayes]\nFor two events\n\\[ P = Q \\]\n\\end{theorem}")[0][1],
    "For two events",
  );
});

test("labels of a note's own bookkeeping are not terms", () => {
  for (const label of ["Exam tip", "Due Friday", "Given", "Find", "Q", "A"]) {
    none(`**${label}**: the kinetic energy of the ball`);
  }
  assert.equal(brief("**Time dilation**: moving clocks run slow, by gamma.").length, 1);
  none("Units:\n\\[ F = N \\]");
  none("**Time complexity**: \\(O(n)\\)\n**Time complexity**: \\(O(n^2)\\)");
  // The next sentence belongs to something else.
  const [force] = brief("A **force** is a push or a pull.\nNow put in two numbers:\n\\[ K = 9 \\]");
  assert.equal(force[2], "a push or a pull.");
});

test("maths that does not draw is never asked, and markup is escaped", () => {
  const broken = buildQuestions("The area of a circle is\n\\[ A = \\frac{1 \\]");
  assert.equal(broken.length, 1);
  assert.deepEqual(pickRound(broken, new Set()), []);
  const [q] = buildQuestions("**Trick**: <img src=x onerror=alert(1)> is only text");
  assert.doesNotMatch(questionHtml(q.answer), /<img/);
});

test("a round starts with what was missed, and then moves on", () => {
  const all = buildQuestions(
    Array.from({ length: 50 }, (_, i) => `**Term ${i}**: the meaning of it, number ${i}.`).join("\n"),
  );
  assert.equal(all.length, 50);
  const missed = new Set([all[30].id, all[7].id]);
  const round = pickRound(all, missed);
  assert.equal(round.length, ROUND_SIZE);
  assert.deepEqual(round.slice(0, 3).map((q) => q.prompt), ["Term 7", "Term 30", "Term 0"]);
  const next = pickRound(all, missed, new Set(round.map((q) => q.id)));
  assert.ok(next.every((q) => !round.includes(q)));
  assert.deepEqual(askAgain([1, 2, 3, 4, 5, 6]), [2, 3, 4, 1, 5, 6]);
  assert.deepEqual(askAgain([1]), [1]);
});

test("a question keeps its name and is found again after edits elsewhere", () => {
  const note = "**Kernel**: everything sent to zero.";
  const [q] = buildQuestions(note);
  const edited = `# New heading\n\nMore words.\n\n${note}`;
  assert.equal(buildQuestions(edited)[0].id, q.id);
  assert.equal(findSource(edited, q), edited.indexOf("**Kernel"));
  assert.ok(findSource("", q) === 0);
  assert.notEqual(buildQuestions("**Kernel**: something else entirely here.")[0].id, q.id);
});

test("long and awkward notes stay fast", () => {
  const part = "## Speed of a wave\nThe speed of a wave is:\n\\[ v = f\\lambda \\]\n\n**Kernel**: all sent to zero.\n\n";
  for (const note of [
    part.repeat(3_000),
    "Theorem 1. If " + "x ".repeat(100_000),
    "**".repeat(60_000),
    "a word. ".repeat(30_000) + "\n\\[ x = 1 \\]",
    "\\[ x = 1 \\]\n".repeat(8_000),
    "called a ".repeat(20_000),
    "line of words\n".repeat(20_000) + "\\[ x = 1 \\]",
  ]) {
    const start = performance.now();
    buildQuestions(note);
    const took = performance.now() - start;
    assert.ok(took < 1_500, `${note.slice(0, 20)}: ${Math.round(took)} ms`);
  }
});
