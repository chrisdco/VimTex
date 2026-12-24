import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNote, splitRows } from "./check-steps/derivation.ts";
import { CantRead, evaluate, parseTex } from "./check-steps/tex-math.ts";

const at = (tex, p = {}) => evaluate(parseTex(tex).node, p).v;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
/** Lines of an aligned block; the result is that of the last line. */
const lines = (...rows) => `\\[\\begin{aligned}${rows.join("\\\\ ")}\\end{aligned}\\]`;
const last = (...rows) => checkNote(lines(...rows)).at(-1);
const holds = (...r) => assert.equal(last(...r).result, "holds", `${r}: ${last(...r).words}`);
const differs = (...r) => assert.equal(last(...r).result, "differs", `${r}: ${last(...r).words}`);
const unknown = (...r) => assert.equal(last(...r).result, "unknown", `${r}: ${last(...r).words}`);

test("reads TeX the way it is printed", () => {
  const x = 0.7;
  near(at("\\sin^2 x", { x }), Math.sin(x) ** 2);
  near(at("\\sin x^2", { x }), Math.sin(x * x));
  near(at("\\sin 2x", { x }), Math.sin(2 * x));
  near(at("\\sin x \\cos x", { x }), Math.sin(x) * Math.cos(x));
  near(at("\\sin^{-1} x", { x }), Math.asin(x));
  near(at("e^{-x^2}", { x }), Math.exp(-x * x));
  near(at("-x^2", { x }), -x * x);
  near(at("x^{-1}", { x }), 1 / x);
  near(at("\\frac12x", { x }), x / 2);
  near(at("\\sqrt[3]{-8}"), -2);
  near(at("\\sqrt2 x", { x }), Math.SQRT2 * x);
  near(at("\\log_2 8"), 3);
  near(at("\\left| -3 \\right|"), 3);
  near(at("2\\left(x+1\\right)\\bigl[x-1\\bigr]", { x }), 2 * (x * x - 1));
  near(at("x_1 + x_{12}", { x_1: 2, x_12: 5 }), 7);
  assert.deepEqual(parseTex("\\alpha x_{n+1} e^{\\pi}").vars, ["alpha", "x_n+1"]);
});

test("refuses what it cannot be sure of", () => {
  for (const tex of [
    "1/ab", "1/2x", "f(x)", "x(t)", "a_n(3)", "\\frac{d}{dx} x^2", "\\frac{dy}{dx}", "f'(x)", "n!",
    "\\int x dx", "\\sum_{k=1}^n k", "\\lim_{x \\to 0} x", "\\begin{pmatrix}1\\end{pmatrix}", "\\vec{a}",
    "x \\pm 1", "2^10", "x2", "x^{(n)}", "a^b^c", "sin x", "speed", "1,000", "3 +", "", "x^\\circ",
    "\\left. x \\right|_0^1", "(x", "\\mathrm{d}x", "f^{-1}(x)", "50\\%", "\\Delta x", "x^*", "2--1",
  ]) assert.throws(() => parseTex(tex), CantRead, tex);
  assert.throws(() => parseTex("(".repeat(100) + "x" + ")".repeat(100)));
});

test("true steps hold", () => {
  holds("(a+b)^2 &= (a+b)(a+b)", "&= a^2 + 2ab + b^2");
  holds("y &= \\sin^2 x + \\cos^2 x", "&= 1");
  holds("y &= \\sin 2x", "&= 2 \\sin x \\cos x");
  holds("y &= x^{-1}", "&= \\frac{1}{x}");
  holds("y &= \\frac{x^2-1}{x-1}", "&= x + 1");
  holds("y &= \\ln x^2", "&= 2 \\ln x");
  holds("y &= \\log 100", "&= 2");
  holds("y &= \\sqrt{x}\\sqrt{x}", "&= x");
  holds("y &= e^{-x^2} e^{x}", "&= e^{x - x^2}");
  holds("(a+b)^2 &= a^2 + 2ab + b^2", "(a-b)^2 &= a^2 - 2ab + b^2");
  holds("y = (x+1)^2", "y = x^2 + 2x + 1");
  holds("(x+1)^2", "&= x^2 + 2x + 1");
});

test("slips are named with an example", () => {
  differs("y &= (a+b)^2", "&= a^2 + b^2");
  differs("y &= -(x - 3)", "&= -x - 3");
  differs("y &= 2(x+1) + x", "&= 3x + 1");
  differs("y &= \\sin 2x", "&= 2 \\sin x");
  differs("y &= e^{-x^2}", "&= e^{x^2}");
  differs("y &= 3 + 4", "&= 8");
  differs("3x = 12", "x &= 12 / 3", "&= 5");
  differs("(a+b)^2 &= a^2 + 2ab + b^2", "(a+b)^2 &= a^2 + ab + b^2");
  assert.equal(
    last("y &= (x+1)^2", "&= x^2 + 1").words,
    "Does not hold, for example at x = 2: 9 and 5.",
  );
  // The line after a slip is judged against the slip, not blamed for it.
  holds("y &= (x+1)^2", "&= x^2 + 1", "&= 1 + x^2");
  differs("y &= (x+1)^2", "&= x^2 + 1", "&= x^2 + 2");
});

test("equations: a solution is put into the line before", () => {
  holds("2x + 3 = 7", "2x = 4", "x = 2");
  holds("ax + b = 0", "x = -\\frac{b}{a}");
  holds("x^2 - 5x + 6 = 0", "x = 2");
  holds("x^2 = 4", "x = 2", "x = -2");
  holds("x^2 = 4", "x = \\sqrt{4}");
  assert.match(last("x^2 = 4", "x = 2").words, /other solutions/);
  differs("2x + 3 = 7", "x = 3");
  differs("2x + 3 = 7", "2x = 10");
  differs("x^2 = 4", "x = 2", "x = 3");
});

test("in doubt, it says it can't check", () => {
  // Two equations in a system, not one from the other.
  unknown("x + y = 5", "x = 2y - 1");
  unknown("y = 2x + 1", "y = -x + 4");
  unknown("y = 2x + 1", "x = 3");
  // One root at a time out of a product.
  unknown("(x-2)(x+3) = 0", "x + 3 = 0", "x = 2");
  // Values put in, constraints, signs, rounding, degrees, constants.
  unknown("y &= x^2 + 1", "&= 2^2 + 1");
  unknown("x^2 + y^2 &= 1", "z &= x^2 + y^2 + xy", "&= 1 + xy");
  unknown("y &= \\sqrt{x^2}", "&= x");
  unknown("y &= \\sqrt{(x-1)^2}", "&= x - 1");
  unknown("y &= \\pi", "&= 3.14");
  unknown("y &= \\frac{100}{3}", "&= 33");
  unknown("y &= \\sin 30", "&= \\frac12");
  unknown("y &= \\sin(x + 90)", "&= \\cos x");
  unknown("y &= 2(x + C)", "&= 2x + C");
  unknown("y &= (a+bi)(a-bi)", "&= a^2 + b^2");
  unknown("y &= a \\times b", "&= -b \\times a");
  unknown("y &= 2\\frac{1}{2}", "&= 2.5");
  unknown("y &= A + A", "&= A");
  unknown("y &= \\int_0^1 x \\, dx", "&= \\frac12");
  unknown("y &= \\frac{d}{dx} x^2", "&= 2x");
  unknown("y &= 1/ab", "&= \\frac{b}{a}");
  unknown("y &= \\sin x / 2", "&= \\sin(x/2) + 1");
  unknown("y &= x + 1", "&\\approx x");
  unknown("y &= x + 1", "&= x + 2 \\quad \\text{since } x = 3");
  unknown("\\sqrt{x} = -2", "x = 4");
  unknown("x^2 = 2", "x = 1.41");
  unknown("y &= x + 1", "&= ");
});

test("an angle in degrees with no degree sign is not called a slip", () => {
  for (const [equation, answer] of [
    ["\\sin x = \\frac12", "x = 30"], ["2\\cos x = 1", "x = 60"], ["\\tan x = 1", "x = 45"],
  ]) assert.equal(last(equation, answer).result, "unknown", equation);
  assert.equal(last("\\sin x = 1", "x = 1").result, "differs");
});

test("text in the note can stop a red mark, and can end a derivation", () => {
  const a = "\\[ y = x^2 + 1 \\]";
  const b = "\\[ = x^2 + 2 \\]";
  assert.equal(checkNote(`${a}\n${b}`)[0].result, "differs");
  assert.equal(checkNote(`${a}\nso, simplifying,\n${b}`)[0].result, "differs");
  assert.equal(checkNote(`Take \\(x = 1\\).\n${a}\n${b}`)[0].result, "unknown");
  assert.deepEqual(checkNote(`${a}\nA new question about ducks.\n\\[ 3x = 5 \\]`), []);
  assert.equal(checkNote(`Work mod 5.\n${a}\n${b}`)[0].result, "unknown");
  assert.deepEqual(checkNote(`${a}`), []);
  // Questions in a list, or two answers, are not steps.
  assert.equal(checkNote("\\[ 2x + 1 = 5 \\]\n\\[ 3x = 9 \\]")[0].result, "unknown");
  assert.deepEqual(checkNote("\\[ x + 1 = 3 \\]\nor\n\\[ x = 5 \\]"), []);
  assert.deepEqual(checkNote("Only words."), []);
});

test("marks name the equation and the row they belong to", () => {
  const marks = checkNote(`\\[ y = 2x \\]\n${lines("&= x + x", "&= 3x")}`);
  assert.deepEqual(
    marks.map((m) => [m.display, m.row, m.rows, m.result]),
    [[1, 0, 2, "holds"], [1, 1, 2, "differs"]],
  );
  assert.equal(splitRows("a \\\\[2pt] \\begin{cases} b \\\\ c \\end{cases} \\\\ {d \\\\ e}").length, 3);
});

test("never claims proof", () => {
  for (const r of [["y=x", "=x"], ["y=x", "=2x"], ["2x=4", "x=2"], ["y=x", "=\\int x"]]) {
    assert.doesNotMatch(last(...r).words, /prove|proof|correct|wrong/i);
  }
});

test("the same note always gets the same answer, quickly", () => {
  const note = lines("y &= (x+1)^2", ...Array.from({ length: 60 }, (_, i) => `&= x^2 + 2x + ${i + 1} - ${i}`));
  const start = performance.now();
  const first = checkNote(note);
  assert.ok(performance.now() - start < 1000);
  assert.deepEqual(checkNote(note), first);
  assert.ok(first.every((m) => m.result === "holds"));
  assert.deepEqual(checkNote("x".repeat(70_000)), []);
});
