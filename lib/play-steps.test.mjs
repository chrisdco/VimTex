import assert from "node:assert/strict";
import { test } from "node:test";
import { findDerivations, hasSteps, readStep } from "./play-steps/find.ts";
import { holdMs, MARK_COLOR, markChange, sayMaths, splitUnits } from "./play-steps/line.ts";
import { FADE_MS, lineAt, planVideo } from "./play-steps/video-plan.ts";

const said = (step) => step.caption.map((p) => p.text).join("");
const mark = (tex) => `\\textcolor{${MARK_COLOR}}{${tex}}`;

test("finds an aligned block, one step per row", () => {
  const [d, ...more] = findDerivations(
    "Solve it.\n\\[ \\begin{aligned} 2x + 3 &= 7 \\\\ 2x &= 4 && \\text{(take 3)} \\\\ x &= 2 \\end{aligned} \\]",
  );
  assert.equal(more.length, 0);
  assert.deepEqual(d.steps.map((s) => s.tex), ["2x + 3 = 7", "2x = 4", "x = 2"]);
  assert.deepEqual(d.steps.map(said), ["Solve it.", "(take 3)", ""]);
  assert.deepEqual(d.steps.map((s) => s.row), [0, 1, 2]);
});

test("finds equations in a row and keeps the words between them", () => {
  const [d] = findDerivations(
    "# Squares\n\\[ y = (x+1)^2 \\]\nUse $a = x$ here:\n\\[ y = x^2 + 2x + 1 \\]",
  );
  assert.deepEqual(d.steps.map(said), ["Squares", "Use a = x here:"]);
  assert.deepEqual(d.steps[1].caption.map((p) => p.math), [false, true, false]);
});

test("one equation, or two with nothing in common, is not a derivation", () => {
  assert.equal(hasSteps("\\[ x = 1 \\]"), false);
  assert.equal(hasSteps("no maths"), false);
  assert.equal(hasSteps("\\[ x = 1 \\]\n\nDucks swim.\n\n\\[ A = 3 \\]"), false);
  assert.equal(hasSteps("\\[ x = 1 + 1 \\]\n\\[ = 2 \\]"), true);
});

test("a change elsewhere keeps the key, a change inside does not", () => {
  const maths = "\\[ x = 1 + 1 \\]\n\\[ = 2 \\]";
  const key = (note) => findDerivations(note)[0].key;
  assert.equal(key(`${maths}\nbye`), key(`${maths}\nbye now`));
  assert.notEqual(key(maths), key(maths.replace("= 2", "= 3")));
});

test("words come out of a row, a matrix and its marks stay", () => {
  assert.deepEqual(readStep("\\text{so } x &= 2 \\quad \\text{by hand} \\tag{1}"), { tex: "x = 2", words: "so by hand" });
  const matrix = "\\begin{pmatrix} 1 & 2 \\end{pmatrix}";
  assert.equal(readStep(`A &= ${matrix}`).tex, `A = ${matrix}`);
  assert.equal(readStep("x_{\\text{max}} &= 2").tex, "x_{\\text{max}} = 2");
});

test("marks what changed and leaves the rest alone", () => {
  assert.equal(markChange("2x + 3 = 7", "2x = 4"), `2 x = ${mark("4")}`);
  assert.equal(markChange("y = (x+1)^2 - x", "= x^2 + 2x + 1 - x"), ` = ${mark("x^2 + 2 x + 1")} - x`);
});

test("marks nothing when it cannot tell", () => {
  assert.equal(markChange("a = b", "c = d"), null);
  assert.equal(markChange("x = 2", "x = 2"), null);
  assert.equal(markChange("x = {a \\over b}", "x = {a \\over c}"), null);
  assert.equal(markChange("x = (1", "x = 2"), null);
});

test("splits into whole pieces", () => {
  assert.deepEqual(splitUnits("\\frac{a}{b} + \\left(x+1\\right)^{2} \\sqrt[3]{x}"), ["\\frac{a}{b}", "+", "\\left(x+1\\right)^{2}", "\\sqrt[3]{x}"]);
});

test("says simple maths in words", () => {
  assert.equal(sayMaths("x^2"), "x squared");
  assert.equal(sayMaths("\\frac{a}{b}"), "a over b");
  assert.equal(sayMaths("y = \\frac{x+1}{2} \\cdot \\sqrt{z}"), "y equals x plus 1, over 2 times the square root of z");
  assert.equal(sayMaths("(x+1)^{3}"), "open bracket x plus 1 close bracket cubed");
  assert.equal(sayMaths("e^{-x}"), "e to the power minus x");
});

test("stays quiet about maths it would say badly", () => {
  for (const tex of ["\\int_0^1 x dx", "x_1", "\\begin{pmatrix} 1 \\end{pmatrix}", "\\sqrt[3]{x}", "f'", ""]) {
    assert.equal(sayMaths(tex), null, tex);
  }
});

test("longer lines stay up longer", () => {
  assert.ok(holdMs("y = x^2 + 2x + 1 - x", "") > holdMs("x = 2", ""));
  assert.ok(holdMs("x = 2", "Divide by two.") > holdMs("x = 2", ""));
});

test("a video gives each line time to be read, then fades to the next", () => {
  const lines = [
    { tex: "x + 1 = 3", words: "" },
    { tex: "x = 2", words: "Take one from both sides." },
  ];
  const plan = planVideo(lines);
  const first = FADE_MS + holdMs(lines[0].tex, "");
  assert.deepEqual(plan.starts, [0, first]);
  assert.equal(plan.total, first + FADE_MS + holdMs(lines[1].tex, lines[1].words));
  assert.deepEqual(lineAt(plan, 0), { at: 0, shown: 0 });
  assert.deepEqual(lineAt(plan, first - 1), { at: 0, shown: 1 });
  assert.deepEqual(lineAt(plan, first + FADE_MS / 2), { at: 1, shown: 0.5 });
  assert.deepEqual(lineAt(plan, plan.total + 999), { at: 1, shown: 1 });
  assert.ok(planVideo(lines, 2).total < plan.total);
});

const R = String.raw;
const block = (rows) => `\\[\\begin{aligned}${rows}\\end{aligned}\\]`;
const apart = (rows) => rows.split(R`\\`).map((r) => `\\[${r}\\]`).join("\n");

test("separate formulas are not played, in one block or in several", () => {
  for (const rows of [
    R`F=ma \\ p=mv`,
    R`F=ma \\ F=kx`,
    R`2x+1=5 \\ 3x=9`,
    R`x+y=5 \\ 2x-y=1`,
    R`v=u+at \\ s=ut+\frac{1}{2}at^2 \\ v^2=u^2+2as`,
    R`A=\pi r^2 \\ C=2\pi r`,
    R`\sin^2x+\cos^2x=1 \\ 1+\tan^2x=\sec^2x`,
    R`\frac{d}{dx}\sin x=\cos x \\ \frac{d}{dx}\cos x=-\sin x`,
    R`P(A)=0.3 \\ P(B)=0.5`,
  ]) {
    assert.deepEqual(findDerivations(block(rows)), [], rows);
    assert.deepEqual(findDerivations(apart(rows)), [], rows);
  }
  assert.equal(hasSteps("\\[ F = ma \\]\nMomentum has the same m.\n\\[ p = mv \\]"), false);
});

test("real derivations are still played", () => {
  for (const rows of [
    R`2x+1=5 \\ 2x=4 \\ x=2`,
    R`5x-3=2x+9 \\ 3x=12 \\ x=4`,
    R`x^2-5x+6=0 \\ (x-2)(x-3)=0`,
    R`y=(x+1)^2 \\ y=x^2+2x+1`,
    R`f(x)=x^2 \\ f'(x)=2x`,
    R`mgh=\frac12mv^2 \\ v=\sqrt{2gh}`,
    R`A=\pi r^2 \\ r=\sqrt{\frac{A}{\pi}}`,
    R`x+y=5 \\ x-y=1 \\ 2x=6 \\ x=3`,
    R`2x+1<5 \\ 2x<4`,
    R`F=ma \\ \Rightarrow a=\frac{F}{m}`,
    R`\int_0^2 3x^2\,dx \\ = 8`,
  ]) assert.equal(findDerivations(block(rows))[0]?.steps.length, rows.split(R`\\`).length, rows);
  assert.equal(findDerivations("\\[ F = ma \\]\nSubstituting for a gives\n\\[ mg - T = \\frac{mv}{t} \\]").length, 1);
  assert.equal(findDerivations("\\[ 2x+1=5 \\]\nTake one away.\n\\[ 2x=4 \\]\n\\[ x=2 \\]")[0].steps.length, 3);
});

test("marks what changed under a hat, a bar or in bold", () => {
  for (const name of ["widehat", "bm", "mathbf", "vec", "overline"]) {
    assert.equal(markChange(`y = \\${name}{a+b}`, `y = \\${name}{a+c}`), `y = \\${name}{a + ${mark("c")}}`);
    assert.equal(markChange(`y = x + \\${name}{a}`, `y = x + \\${name}{b}`), `y = x + ${mark(`\\${name}{b}`)}`);
    assert.equal(markChange(`y = \\${name}{a+b}_1`, `y = \\${name}{a+c}_1`), `y = \\${name}{a + ${mark("c")}}_1`);
  }
  assert.equal(markChange("y = \\vec{\\bm{a+b}}", "y = \\vec{\\bm{a+c}}"), `y = \\vec{\\bm{a + ${mark("c")}}}`);
});

test("every marked line can be drawn", async () => {
  const katex = (await import("katex")).default;
  for (const name of ["widehat", "widetilde", "bm", "boldsymbol", "mathbf", "mathrm", "vec", "overline", "overbrace", "dot"]) {
    const line = markChange(`y = \\${name}{a+b}`, `y = \\${name}{a+c}`);
    assert.ok(katex.renderToString(line, { throwOnError: true }).includes("#0a0b0c"), line);
  }
});
