import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyAiPatch,
  extractPatchBlock,
  parsePatchBody,
  PATCH_EDIT_END,
  PATCH_EDIT_START,
  PATCH_FIND,
  PATCH_THEN,
} from "./ai-patch.ts";

describe("ai-patch parse", () => {
  it("parses a single FIND/THEN hunk", () => {
    const body = `${PATCH_FIND}
alpha
${PATCH_THEN}
beta`;
    const proposal = parsePatchBody(body);
    assert.ok(proposal);
    assert.equal(proposal.hunks.length, 1);
    assert.equal(proposal.hunks[0].find, "alpha");
    assert.equal(proposal.hunks[0].then, "beta");
    assert.equal(proposal.hunks[0].id, "h0");
  });

  it("parses multi-hunk patches with multiline FIND", () => {
    const body = `${PATCH_FIND}
line one
line two
${PATCH_THEN}
ONE
TWO
${PATCH_FIND}
tail
${PATCH_THEN}
TAIL`;
    const proposal = parsePatchBody(body);
    assert.ok(proposal);
    assert.equal(proposal.hunks.length, 2);
    assert.equal(proposal.hunks[0].find, "line one\nline two");
    assert.equal(proposal.hunks[0].then, "ONE\nTWO");
    assert.equal(proposal.hunks[1].find, "tail");
    assert.equal(proposal.hunks[1].then, "TAIL");
  });

  it("rejects empty FIND", () => {
    const body = `${PATCH_FIND}
${PATCH_THEN}
x`;
    assert.equal(parsePatchBody(body), null);
  });

  it("extracts patch block from assistant text", () => {
    const raw = `Done.
${PATCH_EDIT_START}
${PATCH_FIND}
a
${PATCH_THEN}
b
${PATCH_EDIT_END}
`;
    const block = extractPatchBlock(raw);
    assert.ok(block);
    assert.equal(block.before.trim(), "Done.");
    assert.match(block.body, /@@@FIND/);
  });

  it("recovers orphan FIND/THEN without @@@PATCH wrapper", () => {
    const raw = `Here is the edit.
${PATCH_FIND}
formula
${PATCH_THEN}
something
${PATCH_EDIT_END}
`;
    const block = extractPatchBlock(raw);
    assert.ok(block);
    assert.equal(block.before.trim(), "Here is the edit.");
    const proposal = parsePatchBody(block.body);
    assert.ok(proposal);
    assert.equal(proposal.hunks[0].find, "formula");
    assert.equal(proposal.hunks[0].then, "something");
  });
});

describe("ai-patch apply", () => {
  it("applies a unique FIND replacement", () => {
    const doc = "hello world\n";
    const result = applyAiPatch(doc, {
      hunks: [{ id: "h0", find: "world", then: "VimTex" }],
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.after, "hello VimTex\n");
      assert.equal(result.hunks[0].applied, true);
      assert.equal(result.hunks[0].startOffset, 6);
    }
  });

  it("applies multiple independent hunks", () => {
    const doc = "aaa\nbbb\nccc\n";
    const result = applyAiPatch(doc, {
      hunks: [
        { id: "h0", find: "aaa", then: "AAA" },
        { id: "h1", find: "ccc", then: "CCC" },
      ],
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.after, "AAA\nbbb\nCCC\n");
      assert.equal(result.hunks.filter((h) => h.applied).length, 2);
    }
  });

  it("skips missing FIND but still applies later hunks", () => {
    const doc = "keep\nme\n";
    const result = applyAiPatch(doc, {
      hunks: [
        { id: "h0", find: "missing", then: "x" },
        { id: "h1", find: "me", then: "you" },
      ],
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.after, "keep\nyou\n");
      assert.equal(result.hunks[0].applied, false);
      assert.equal(result.hunks[1].applied, true);
    }
  });

  it("rejects ambiguous FIND", () => {
    const doc = "xx xx";
    const result = applyAiPatch(doc, {
      hunks: [{ id: "h0", find: "xx", then: "y" }],
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error, /more than once/);
    }
  });

  it("allows empty THEN (delete)", () => {
    const doc = "before\nDELETE ME\nafter";
    const result = applyAiPatch(doc, {
      hunks: [{ id: "h0", find: "\nDELETE ME", then: "" }],
    });
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.after, "before\nafter");
  });

  it("end-to-end: extract + parse + apply multi-hunk", () => {
    const doc = "Title\nE = mc^2\nThanks\n";
    const raw = `Fixed notation.
${PATCH_EDIT_START}
${PATCH_FIND}
E = mc^2
${PATCH_THEN}
E = mc^{2}
${PATCH_FIND}
Thanks
${PATCH_THEN}
Thank you
${PATCH_EDIT_END}`;
    const block = extractPatchBlock(raw);
    assert.ok(block);
    const proposal = parsePatchBody(block.body);
    assert.ok(proposal);
    const result = applyAiPatch(doc, proposal);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.after, "Title\nE = mc^{2}\nThank you\n");
      assert.equal(result.hunks.length, 2);
    }
  });
});

describe("ai-patch hunks are matched against the note the model saw", () => {
  const hunks = (...pairs) => ({
    hunks: pairs.map(([find, then], i) => ({ id: `h${i}`, find, then })),
  });

  it("applies a rename chain whose first result looks like the second FIND", () => {
    const result = applyAiPatch("u = 1\nv = 2\n", hunks(["u =", "v ="], ["v =", "w ="]));
    assert.equal(result.ok, true);
    assert.deepEqual(result.hunks.map((h) => h.applied), [true, true]);
    assert.equal(result.after, "v = 1\nw = 2\n");
  });

  it("swaps two lines", () => {
    const result = applyAiPatch("aa\nbb\ncc", hunks(["aa", "bb"], ["bb", "aa"]));
    assert.equal(result.after, "bb\naa\ncc");
  });

  it("still lets a later hunk refine text an earlier hunk wrote", () => {
    const result = applyAiPatch("aa\nzz", hunks(["aa", "long new line"], ["new", "fresh"]));
    assert.equal(result.after, "long fresh line\nzz");
  });

  it("places hunks correctly when they arrive out of order", () => {
    const result = applyAiPatch("1 2 3 4", hunks(["3", "three"], ["1", "one"], ["4", "3"], ["2", "3"]));
    assert.equal(result.after, "one 3 three 3");
  });
});

describe("ai-patch keeps the reply's line breaks", () => {
  const run = (doc, raw) => applyAiPatch(doc, parsePatchBody(extractPatchBlock(raw).body));

  it("keeps a blank line at the end of the last THEN when FIND had one too", () => {
    const doc = "one\n\ntwo\n";
    const raw = "@@@PATCH\n@@@FIND\none\n\n@@@THEN\nONE\n\n@@@END";
    assert.equal(run(doc, raw).after, "ONE\n\ntwo\n");
  });

  it("does not join lines when the FIND ends with a line break", () => {
    const raw = "@@@PATCH\n@@@FIND\none\n\n\n@@@THEN\nONE\n\n\n@@@END";
    assert.equal(run("one\n\ntwo", raw).after, "ONE\n\ntwo");
  });

  it("still ignores a stray blank line before @@@END", () => {
    const raw = "@@@PATCH\n@@@FIND\none\n@@@THEN\nONE\n\n@@@END";
    assert.equal(run("one\ntwo", raw).after, "ONE\ntwo");
  });

  it("matches a note with \\n when the reply uses \\r\\n", () => {
    const raw = "@@@PATCH\r\n@@@FIND\r\none\r\ntwo\r\n@@@THEN\r\nONE\r\nTWO\r\n@@@END";
    assert.equal(run("one\ntwo\n", raw).after, "ONE\nTWO\n");
  });
});
