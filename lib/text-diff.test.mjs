import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { diffLines, focusDiffLines, summarizeDiff } from "./text-diff.ts";

describe("text-diff", () => {
  it("marks unchanged lines as same", () => {
    const lines = diffLines("a\nb\nc", "a\nb\nc");
    assert.equal(lines.every((l) => l.kind === "same"), true);
    assert.deepEqual(summarizeDiff(lines), { added: 0, removed: 0 });
  });

  it("detects insertions and deletions", () => {
    const lines = diffLines("a\nc", "a\nb\nc");
    const summary = summarizeDiff(lines);
    assert.equal(summary.added, 1);
    assert.equal(summary.removed, 0);
    assert.ok(lines.some((l) => l.kind === "add" && l.text === "b"));
  });

  it("detects replacements", () => {
    const lines = diffLines("hello", "world");
    const summary = summarizeDiff(lines);
    assert.equal(summary.removed, 1);
    assert.equal(summary.added, 1);
  });

  it("focuses changed lines with context and gaps", () => {
    const before = ["a", "b", "c", "d", "e", "f", "g"].join("\n");
    const after = ["a", "b", "c", "D", "e", "f", "g"].join("\n");
    const focused = focusDiffLines(diffLines(before, after), 1);
    assert.equal(focused[0]?.type, "gap");
    const texts = focused
      .filter((row) => row.type === "line")
      .map((row) => row.line.text);
    assert.deepEqual(texts, ["c", "d", "D", "e"]);
    assert.ok(focused.some((row) => row.type === "gap"));
  });

  it("keeps two small edits apart in a very long note", () => {
    const lines = Array.from({ length: 5_000 }, (_, i) => `line ${i}`);
    const after = lines.with(3, "changed").toSpliced(4_990, 1).join("\n");
    const changed = diffLines(lines.join("\n"), after).filter((l) => l.kind !== "same");
    assert.deepEqual(changed, [
      { kind: "del", text: "line 3", beforeLine: 4 },
      { kind: "add", text: "changed", afterLine: 4 },
      { kind: "del", text: "line 4990", beforeLine: 4_991 },
    ]);
  });

  it("numbers and texts of both sides always add up, however long the note", () => {
    let seed = 7;
    const below = (n) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let run = 0; run < 500; run += 1) {
      const make = () => Array.from({ length: below(30) + 1 }, () => `l${below(20)}`);
      const [a, b] = [make(), make()];
      const rows = diffLines(a.join("\n"), b.join("\n"), 1 + below(6));
      const before = rows.filter((l) => l.kind !== "add");
      const after = rows.filter((l) => l.kind !== "del");
      assert.deepEqual(before.map((l) => l.text), a);
      assert.deepEqual(after.map((l) => l.text), b);
      assert.deepEqual(before.map((l) => l.beforeLine), a.map((_, i) => i + 1));
      assert.deepEqual(after.map((l) => l.afterLine), b.map((_, i) => i + 1));
    }
  });
});
