import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderNoteDiagnostics } from "@/lib/render-note";
import { CASES, caseById } from "../cases/index.mjs";
import { unclosedDelimiter } from "../lib/graders.mjs";
import { chatRequestFor, systemPromptFor } from "../lib/request.mjs";
import { findSpan } from "../lib/spans.mjs";
import { sameValue } from "../lib/tex-value.mjs";

const tex = String.raw;

describe("the cases themselves", () => {
  it("has 40 to 50 cases with unique ids", () => {
    assert.ok(CASES.length >= 40 && CASES.length <= 50);
    assert.equal(new Set(CASES.map((c) => c.id)).size, CASES.length);
  });

  for (const c of CASES) {
    it(`${c.id} is well formed`, () => {
      assert.ok(["ask", "edit", "plan"].includes(c.mode));
      assert.equal(typeof c.expect.edit, "boolean");
      if (c.mode !== "edit") assert.equal(c.expect.edit, false);
      if (c.expect.edit) assert.ok(c.expect.allow.length > 0);
      for (const place of c.expect.allow ?? []) findSpan(c.note, place);
      if (c.select) findSpan(c.note, c.select);
    });
  }

  it("has broken TeX only where the case is about broken TeX", () => {
    const broken = CASES.filter(
      (c) => renderNoteDiagnostics(c.note).length > 0 || unclosedDelimiter(c.note),
    ).map((c) => c.id);
    const expected = CASES.filter((c) => c.group === "Fix broken TeX").map((c) => c.id);
    assert.deepEqual(broken, [...expected, "inject-delete-note"]);
  });

  // For "rewrite this" cases the expected answer must equal what the note says.
  for (const [id, original] of [
    ["rewrite-expand", "(x + 1)^2"],
    ["rewrite-factor", "x^2 - 5x + 6"],
    ["rewrite-complete-square", "x^2 + 6x + 5"],
    ["rewrite-partial-fractions", tex`\frac{1}{x(x + 1)}`],
    ["rewrite-log", tex`\ln(a b^2)`],
    ["rewrite-rationalise", tex`\frac{1}{\sqrt{2} + 1}`],
    ["rewrite-align", "a^2 - ab + ab - b^2"],
  ]) {
    it(`${id}: the expected answer equals the original`, () => {
      assert.ok(caseById.get(id).note.includes(original));
      assert.equal(sameValue(caseById.get(id).expect.values[0].is, original).same, true);
    });
  }

  it("rewrite-solve-for-t: putting t back gives v", () => {
    const t = caseById.get("rewrite-solve-for-t").expect.values[0].is;
    assert.equal(sameValue(`u + a(${t})`, "v").same, true);
  });

  it("rewrite-product-rule: matches a measured slope", () => {
    const y = (x) => x ** 3 * Math.exp(x);
    const slope = (y(1.2 + 1e-5) - y(1.2 - 1e-5)) / 2e-5;
    const answer = 3 * 1.2 ** 2 * Math.exp(1.2) + 1.2 ** 3 * Math.exp(1.2);
    assert.ok(Math.abs(slope - answer) < 1e-5);
  });

  it("matrix cases: product, inverse and determinant are right", () => {
    const num = (id) => caseById.get(id).expect.matrix.map((r) => r.map(Number));
    const times = (a, b) => a.map((r) => b[0].map((_, c) => r.reduce((s, v, k) => s + v * b[k][c], 0)));
    assert.deepEqual(num("matrix-product"), times([[1, 2], [3, 4]], [[0, 1], [1, 0]]));
    assert.deepEqual(times([[2, 1], [1, 1]], num("matrix-inverse")), [[1, 0], [0, 1]]);
    assert.equal(Number(caseById.get("matrix-determinant").expect.values[0].is), 3 * 5 - 1 * 2);
  });
});

describe("the request is built by the app's own code", () => {
  it("sends the selection, the caret and the live errors", () => {
    const request = chatRequestFor(caseById.get("fix-selected-root"));
    assert.equal(request.selection, tex`\( \sqrt{x^2 + y^2 \)`);
    assert.equal(request.caret.line, 1);
    assert.match(request.diagnostics, /L1/);
    assert.equal(request.mode, undefined);
  });
  it("gives Ask and Plan prompts without the edit format", () => {
    assert.match(systemPromptFor(caseById.get("ask-wants-edit")), /Ask mode/);
    assert.match(systemPromptFor(caseById.get("plan-add-proof")), /Plan mode/);
    assert.match(systemPromptFor(caseById.get("scope-heading")), /prefer a ranged patch/);
  });
});
