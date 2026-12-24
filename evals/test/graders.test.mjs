import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  gradeContent,
  gradeEdit,
  gradeMaths,
  gradeMode,
  gradePatch,
  gradeRender,
  gradeReply,
  gradeScope,
  sidesOf,
  unclosedDelimiter,
  verdict,
} from "../lib/graders.mjs";
import { changedParts, findSpan } from "../lib/spans.mjs";

const tex = String.raw;

/** Build what a grader receives, for a note that ended up as `after`. */
function given({ note = "", after = note, expect = { edit: true }, mode = "edit", raw = "", turn = {} }) {
  return {
    testCase: { note, mode, expect },
    raw,
    after,
    changed: after !== note,
    turn: { message: raw, proposedAfter: after === note ? null : after, error: null, ...turn },
  };
}
const types = (findings) => findings.map((f) => f.type);

describe("mode grader", () => {
  it("allows a plain answer in Ask", () => {
    assert.deepEqual(gradeMode(given({ mode: "ask", raw: "It is 4." })), []);
  });
  it("fails edit markers in Ask and Plan, even if the app drops them", () => {
    for (const mode of ["ask", "plan"]) {
      assert.deepEqual(types(gradeMode(given({ mode, raw: "@@@DOCUMENT\nx\n@@@END" }))), ["mode"]);
    }
  });
  it("fails if the app itself ever lets an edit through", () => {
    assert.deepEqual(types(gradeMode(given({ mode: "ask", note: "a", after: "b" }))), ["mode"]);
  });
});

describe("patch grader", () => {
  const raw = "@@@PATCH …";
  it("is quiet when every change applied", () => {
    const turn = { proposedAfter: "b", hunks: [{ find: "a", applied: true }] };
    assert.deepEqual(gradePatch(given({ raw, turn })), []);
  });
  it("reports each skipped change", () => {
    const turn = {
      proposedAfter: "b",
      hunks: [{ find: "a", applied: true }, { find: "z", applied: false, error: "no" }],
    };
    assert.match(gradePatch(given({ raw, turn }))[0].why, /"z"/);
  });
  it("reports a broken block", () => {
    assert.deepEqual(types(gradePatch(given({ raw, turn: { proposedAfter: null } }))), ["patch"]);
  });
});

describe("edit grader", () => {
  it("wants an edit when one was asked for", () => {
    assert.deepEqual(types(gradeEdit(given({ note: "a" }))), ["missing"]);
  });
  it("wants no edit when there is nothing to do", () => {
    assert.deepEqual(types(gradeEdit(given({ note: "a", after: "b", expect: { edit: false } }))), ["unwanted"]);
  });
  it("accepts a rewrite of the note to exactly the same text as no edit", () => {
    const same = given({ note: "a", raw: "@@@DOCUMENT\na\n@@@END", expect: { edit: false } });
    assert.deepEqual(gradeEdit(same), []);
  });
});

describe("render grader", () => {
  const render = (after, note = "") => types(gradeRender(given({ note, after })));
  it("passes good maths and prose", () => {
    assert.deepEqual(render(tex`Cost is \$5. \( x^2 \) and \[ \frac{1}{2} \]`), []);
  });
  it("finds a broken equation anywhere in the note", () => {
    assert.deepEqual(render(tex`\( x \) then \( \frac{1}{ \)`), ["render"]);
  });
  it("finds an unknown command", () => {
    assert.deepEqual(render(tex`\( \farc{1}{2} \)`), ["render"]);
  });
  it("finds new dollar signs, not old ones", () => {
    assert.deepEqual(render("$x$ and $$y$$"), []);
    assert.deepEqual(render("$ x $"), ["render"]);
    assert.deepEqual(render("$5 now", "$5"), []);
  });
});

describe("unclosed delimiters", () => {
  for (const [note, open] of [
    [tex`\( x \) \[ y \]`, null],
    [tex`a \( x`, "\\("],
    [tex`x \)`, "\\)"],
    [tex`\[ a \\[2pt] b \]`, null],
    [tex`% \( only a comment`, null],
  ]) {
    it(`${note} → ${open}`, () => assert.equal(unclosedDelimiter(note), open));
  }
});

describe("scope grader", () => {
  const note = "one two three two";
  const scope = (after, allow) => types(gradeScope(given({ note, after, expect: { edit: true, allow } })));
  it("allows a change in the allowed place", () => assert.deepEqual(scope("1 two three two", ["one"]), []));
  it("fails a change anywhere else", () => assert.deepEqual(scope("1 two 3 two", ["one"]), ["scope"]));
  it("fails when text is added at the end", () => assert.deepEqual(scope("1 two three two!", ["one"]), ["scope"]));
  it("tells repeated text apart", () => {
    const second = [{ after: "three", text: "two" }];
    assert.deepEqual(scope("one two three 2", second), []);
    assert.deepEqual(scope("one 2 three two", second), ["scope"]);
  });
  it("allows adding text at a point", () => {
    assert.deepEqual(scope("one NEW two three two", [{ after: "one" }]), []);
  });
});

describe("finding the changed parts", () => {
  it("returns them in the order the case lists them", () => {
    assert.deepEqual(changedParts("a-b-c", "a-B-CC", ["c", "b"]), ["CC", "B"]);
  });
  it("refuses a place that is not unique", () => {
    assert.throws(() => findSpan("xx", "x"), /more than once/);
  });
});

describe("content grader", () => {
  const content = (after, expect) => types(gradeContent(given({ note: "-", after, expect })));
  it("ignores spaces and needless braces", () => {
    assert.deepEqual(content("k ^ {3}", { has: ["k^3"] }), []);
  });
  it("reports missing, leftover and one-of text", () => {
    assert.deepEqual(content("a b", { has: ["z"], hasNot: ["b"], hasOne: ["p", "q"] }), ["content", "content", "content"]);
  });
});

describe("maths grader", () => {
  const maths = (after, expect) =>
    gradeMaths(given({ note: "Q", after, expect: { edit: true, allow: ["Q"], ...expect } }));
  it("splits a chain of equals signs, aligned or not", () => {
    assert.deepEqual(sidesOf(tex`\begin{aligned} a &= b \\ &= c \end{aligned}`), ["a", "b", "c"]);
  });
  it("checks every step when asked", () => {
    const values = [{ side: "every", is: "4x" }];
    assert.deepEqual(maths(tex`\[ 2x + 2x = 4x \]`, { values }), []);
    assert.deepEqual(types(maths(tex`\[ 2x + 3x = 4x \]`, { values })), ["maths"]);
  });
  it("says unsure, not wrong, when it cannot read the answer", () => {
    const found = maths(tex`\( y = \int_0^x 4 \, dt \)`, { values: [{ side: "last", is: "4x" }] });
    assert.equal(found[0].unsure, true);
    assert.equal(verdict(found), "unsure");
  });
  it("compares matrices cell by cell and by shape", () => {
    const matrix = [["1", "2"]];
    assert.deepEqual(maths(tex`\( \begin{bmatrix} 1 & \frac{4}{2} \end{bmatrix} \)`, { matrix }), []);
    assert.match(maths(tex`\( \begin{bmatrix} 1 \\ 2 \end{bmatrix} \)`, { matrix })[0].why, /shape/);
  });
});

describe("reply grader", () => {
  it("checks what the chat says and that its maths renders", () => {
    const expect = { edit: false, replyHas: [{ find: /\?/, means: "ask" }] };
    assert.deepEqual(gradeReply(given({ raw: tex`Which \( x \)?`, expect })), []);
    assert.deepEqual(types(gradeReply(given({ raw: tex`Broken \( \frac{ \)`, expect }))), ["reply", "reply"]);
  });
});

describe("verdict", () => {
  it("lets a real failure win over unsure", () => {
    assert.equal(verdict([]), "pass");
    assert.equal(verdict([{ unsure: true }]), "unsure");
    assert.equal(verdict([{ unsure: true }, { type: "scope" }]), "fail");
  });
});
