import assert from "node:assert/strict";
import test from "node:test";
import { renderTexDraft } from "./render-note.ts";
import { setTeamMacros } from "./shared-macros.ts";

// A file of its own: other macro tests use up the page's macro time on purpose.
test("a half-typed equation can use a team macro", () => {
  const typed = "x \\in \\Teamset^{n";
  assert.equal(renderTexDraft(typed, true), null);
  setTeamMacros([{ name: "Teamset", args: 0, body: "\\mathbb{R}" }]);
  assert.match(renderTexDraft(typed, true) ?? "", /mathbb/);
});
