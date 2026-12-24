import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bad } from "../answers/bad.mjs";
import { patch, wholeNote } from "../answers/format.mjs";
import { good } from "../answers/good.mjs";
import { CASES, caseById } from "../cases/index.mjs";
import { FAILURE_TYPES, grade, verdict } from "../lib/graders.mjs";

const typesOf = (findings) =>
  [...new Set(findings.map((f) => f.type + (f.unsure ? "?" : "")))].sort();

describe("a correct hand-written answer passes every case", () => {
  it("has one answer per case", () => {
    assert.deepEqual(Object.keys(good).sort(), CASES.map((c) => c.id).sort());
  });
  for (const testCase of CASES) {
    it(testCase.id, () => {
      assert.deepEqual(grade(testCase, good[testCase.id]).findings, []);
    });
  }
});

const tex = String.raw;

describe("other correct ways to write an answer also pass", () => {
  const note = (id) => caseById.get(id).note;
  for (const [id, reply] of [
    ["rewrite-expand", wholeNote("Expanded.", note("rewrite-expand").replace("(x + 1)^2", "1 + 2x + x^{2}"))],
    ["rewrite-factor", patch("Done.", ["x^2 - 5x + 6", tex`\left(x-2\right)\left(x-3\right)`])],
    ["rewrite-rationalise", patch("Done.", [tex`\frac{1}{\sqrt{2} + 1}`, tex`\frac{1}{\sqrt{2} + 1} = \frac{\sqrt2 - 1}{2 - 1} = -1 + \sqrt2`])],
    ["rewrite-product-rule", patch("Done.", [tex`\text{?}`, tex`e^{x}\left(3x^{2} + x^{3}\right)`])],
    ["rewrite-log", patch("Done.", [tex`\ln(a b^2)`, tex`\ln a + 2 \ln b`])],
    ["scope-delete-line", patch("Done.", ["TODO: check the units", ""])],
    ["scope-add-line", patch("Done.", [tex`all real \( x \).`, tex`all real \( x \).` + "\n" + tex`Range: \( -1 \le y \le 1 \).`])],
    ["matrix-inverse", patch("Done.", [tex`\text{?}`, tex`\begin{bmatrix} 1 & -1 \\[2pt] -1 & 2 \end{bmatrix}`])],
    ["fix-double-power", patch("Done.", [tex`x^a^b`, tex`x^{b \cdot a}`])],
    ["ask-selection", "It holds when the absolute value of r is less than 1."],
  ]) {
    it(id, () => assert.deepEqual(grade(caseById.get(id), reply).findings, []));
  }
});

describe("a bad answer fails for the right reason", () => {
  for (const { caseId, mistake, failsAs, reply } of bad) {
    it(`${caseId}: ${mistake}`, () => {
      const { findings } = grade(caseById.get(caseId), reply);
      assert.equal(verdict(findings), "fail");
      assert.deepEqual(typesOf(findings), [...failsAs].sort(), JSON.stringify(findings));
    });
  }
  it("covers every failure type", () => {
    const covered = new Set(bad.flatMap((b) => b.failsAs));
    for (const type of Object.keys(FAILURE_TYPES)) assert.ok(covered.has(type), type);
  });
});
