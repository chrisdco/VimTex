import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lastMatrix, sameValue, UnsupportedTex } from "../lib/tex-value.mjs";

const tex = String.raw;
const same = (a, b) => sameValue(a, b).same;

describe("comparing TeX by value", () => {
  for (const [a, b] of [
    ["x^2 + 2x + 1", "(x+1)^2"],
    [tex`\frac12`, "0.5"],
    [tex`\left(\frac{a}{b}\right)^{2}`, tex`\dfrac{a^2}{b^2}`],
    [tex`\sin^2 x + \cos^2 x`, "1"],
    [tex`\sin 2x`, tex`2 \sin x \cos x`],
    [tex`\ln(a b^2)`, tex`\ln a + 2\ln b`],
    [tex`\sqrt[3]{x}`, tex`x^{\frac{1}{3}}`],
    [tex`\tan^{-1} x`, tex`\arctan x`],
    ["-x^2", "0 - x \\cdot x"],
    ["x^12", "2x"],
    [tex`e^{\ln x}`, "x."],
    [tex`v_0 t \, + x_{12}`, "x_{12} + tv_0"],
  ]) {
    it(`${a}  =  ${b}`, () => assert.equal(same(a, b), true));
  }

  for (const [a, b] of [
    ["x^2 + 1", "(x+1)^2"],
    ["-x^2", "(-x)^2"],
    ["x^{a^b}", "x^{ab}"],
    [tex`\sin x`, tex`\cos x`],
    [tex`\frac{u-v}{a}`, tex`\frac{v-u}{a}`],
    ["x_1", "x_2"],
    ["2701", "2700"],
  ]) {
    it(`${a}  is not  ${b}`, () => assert.equal(same(a, b), false));
  }

  for (const odd of [tex`\int_0^1 x dx`, "1/2x", "f(x)", tex`\text{two}`, "", "x^", "(x", "|x|", tex`\sin(x)^2`]) {
    it(`does not guess: ${odd || "(empty)"}`, () => {
      assert.throws(() => sameValue(odd, "x"), UnsupportedTex);
    });
  }

  it("does not decide when no test point is usable", () => {
    assert.throws(() => sameValue(tex`\sqrt{-1-x^2}`, "x"), UnsupportedTex);
  });
});

describe("reading a matrix", () => {
  it("takes the last one, with any brackets and row spacing", () => {
    const found = lastMatrix(tex`\begin{pmatrix} 9 \end{pmatrix} = \begin{bmatrix} 1 & -x \\[4pt] 0 & \frac{1}{2} \\ \end{bmatrix}`);
    assert.deepEqual(found, [["1", "-x"], ["0", tex`\frac{1}{2}`]]);
  });
  it("returns null without a matrix", () => assert.equal(lastMatrix("x"), null));
});
