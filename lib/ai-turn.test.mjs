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
});
