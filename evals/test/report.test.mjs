import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { patch } from "../answers/format.mjs";
import { htmlReport } from "../lib/html-report.mjs";
import { agreement, compareRuns, gradeRun, likelyRange, loadRun } from "../lib/runs.mjs";
import { HAND_NOTICE, textReport } from "../lib/text-report.mjs";

const noLabels = () => ({});
const model = (name, replies, extra = {}) =>
  gradeRun({
    name,
    source: "model",
    model: "test/model",
    answers: replies.map(([caseId, reply]) => ({ caseId, reply, latencyMs: 1000 })),
    ...extra,
  });

describe("reports", () => {
  it("never shows hand-written answers as a score", () => {
    const runs = [gradeRun(loadRun("hand-good")), gradeRun(loadRun("hand-bad"))];
    for (const out of [textReport(runs, noLabels), htmlReport(runs, noLabels)]) {
      assert.ok(out.split("This is not a model").length - 1 >= 2);
      assert.doesNotMatch(out.replace(/<style>[\s\S]*?<\/style>/, ""), /\d%/);
    }
    assert.match(HAND_NOTICE, /by hand/);
  });

  it("escapes whatever a model writes", () => {
    const run = model("<img src=x>", [["noop-thanks", "<script>alert(1)</script>"], ["ask-wants-edit", "<b>hi</b>"]]);
    const html = htmlReport([run], noLabels);
    assert.doesNotMatch(html, /<script>|<b>hi|<img/);
  });

  it("compares two runs case by case, with repeats", () => {
    const a = model("a", [["noop-thanks", "Bye."], ["noop-thanks", ""], ["ask-wants-edit", "Use Edit."]], { promptHash: "1" });
    const b = model("b", [["noop-thanks", "Bye."], ["ask-wants-edit", "No."], ["ask-selection", "x"]], { promptHash: "2" });
    const c = compareRuns(a, b);
    assert.deepEqual(c.better.map((r) => r.testCase.id), ["noop-thanks"]);
    assert.deepEqual(c.worse.map((r) => r.testCase.id), ["ask-wants-edit"]);
    assert.equal(c.onlyInOne, 1);
    assert.equal(c.promptChanged, true);
  });

  it("does not call an undecided answer worse", () => {
    const answer = (value) => patch("Done.", ["\\text{?}", value]);
    const a = model("a", [["matrix-determinant", answer("13")]]);
    const b = model("b", [["matrix-determinant", answer("\\int_0^{13} 1 \\, dx")]]);
    assert.equal(b.items[0].verdict, "unsure");
    assert.equal(compareRuns(a, b).worse.length, 0);
  });

  it("counts a failed request and skips a deleted case", () => {
    const run = gradeRun({ name: "x", source: "model", answers: [{ caseId: "noop-thanks", reply: "", error: "429" }, { caseId: "gone", reply: "" }] });
    assert.equal(run.items[0].verdict, "fail");
    assert.equal(run.items[0].findings[0].type, "call");
    assert.deepEqual(run.unknown, ["gone"]);
  });

  it("gives a wide range for a small sample", () => {
    const [low, high] = likelyRange(8, 10);
    assert.ok(low > 0.48 && low < 0.5 && high > 0.94 && high < 0.95);
    assert.equal(likelyRange(0, 0), null);
  });

  it("measures the graders against a person's labels", () => {
    const { items } = model("a", [["noop-thanks", "Bye."], ["ask-wants-edit", "No."], ["ask-selection", "|r| < 1"]]);
    const a = agreement(items, {
      "noop-thanks#1": { human: "pass" },
      "ask-wants-edit#1": { human: "pass" },
      "ask-selection#1": { human: "fail" },
    });
    assert.deepEqual(a, { labelled: 3, agree: 1, missed: ["ask-selection#1"], tooStrict: ["ask-wants-edit#1"] });
  });
});
