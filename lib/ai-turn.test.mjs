import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveAiTurn } from "./ai-turn.ts";

const patch = (find, then) =>
  `Done.\n@@@PATCH\n@@@FIND\n${find}\n@@@THEN\n${then}\n@@@END`;

describe("resolveAiTurn", () => {
  it("proposes a patched note in Edit mode", () => {
    const turn = resolveAiTurn({ raw: patch("b", "B"), before: "a\nb", mode: "edit" });
    assert.equal(turn.proposedAfter, "a\nB");
    assert.equal(turn.kind, "patch");
    assert.equal(turn.message, "Done.");
  });

  it("never proposes an edit in Ask, Plan or Coach", () => {
    for (const mode of ["ask", "plan", "coach"]) {
      for (const raw of [patch("b", "B"), "@@@DOCUMENT\nnew\n@@@END"]) {
        const turn = resolveAiTurn({ raw, before: "a\nb", mode });
        assert.equal(turn.proposedAfter, null);
        assert.equal(turn.hunks, undefined);
      }
    }
  });

  it("reports a patch that does not match", () => {
    const turn = resolveAiTurn({ raw: patch("zzz", "B"), before: "a\nb", mode: "edit" });
    assert.equal(turn.proposedAfter, null);
    assert.match(turn.error, /not found/);
  });

  it("takes a full replacement in Edit mode", () => {
    const turn = resolveAiTurn({ raw: "@@@DOCUMENT\nnew\n@@@END", before: "old", mode: "edit" });
    assert.equal(turn.proposedAfter, "new");
    assert.equal(turn.kind, "document");
  });

  it("does not say the note was updated when it was not", () => {
    const raw = "@@@PATCH\n@@@FIND\nb\n@@@THEN\nB\n@@@END";
    for (const mode of ["ask", "plan", "coach"]) {
      const turn = resolveAiTurn({ raw, before: "a\nb", mode });
      assert.doesNotMatch(turn.message, /updated the note/i);
    }
    const failed = resolveAiTurn({ raw, before: "zzz", mode: "edit" });
    assert.doesNotMatch(failed.message, /updated the note/i);
    const worked = resolveAiTurn({ raw, before: "a\nb", mode: "edit" });
    assert.equal(worked.message, "Updated the note.");
  });

  it("refuses a full replacement when the model saw only part of the note", () => {
    const turn = resolveAiTurn({
      raw: "@@@DOCUMENT\nstart\n…\nend\n@@@END",
      before: "start\nmiddle\nend",
      mode: "edit",
      truncated: true,
    });
    assert.equal(turn.proposedAfter, null);
    assert.match(turn.error, /too long/);
  });

  it("does not show raw edit markers when the reply was cut off", () => {
    for (const raw of ["Fixing it.\n@@@PATCH\n@@@FIND\nb\n@@@THEN\nB", "Fixing it.\n@@@DOCUMENT\na\nB"]) {
      const turn = resolveAiTurn({ raw, before: "a\nb", mode: "edit" });
      assert.equal(turn.proposedAfter, null);
      assert.doesNotMatch(turn.message, /@@@/);
      assert.match(turn.message, /^Fixing it\./);
      assert.match(turn.error, /cut off/);
    }
  });

  it("counts the changes it had to leave out", () => {
    const raw = "@@@PATCH\n@@@FIND\nb\n@@@THEN\nB\n@@@FIND\nzzz\n@@@THEN\nZ\n@@@END";
    const turn = resolveAiTurn({ raw, before: "a\nb", mode: "edit" });
    assert.equal(turn.proposedAfter, "a\nB");
    assert.equal(turn.skipped, 1);
  });
});

it("a patch without its start marker is still refused when it was cut off", () => {
  const raw = "Done.\n@@@FIND\nx = 1\n@@@THEN\nx = 31415";
  const turn = resolveAiTurn({ raw: raw.slice(0, -3), before: "x = 1", mode: "edit" });
  assert.equal(turn.proposedAfter, null);
  assert.match(turn.error, /cut off/);
  assert.equal(turn.message, "Done.");
});
