// Renders the real chat components on every frame of a fake stream.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import "../evals/alias.mjs";
import { parseInline, splitAnswer } from "./chat-answer.ts";
import { parsePracticeReply } from "./practice-reply.ts";
import {
  buildSlashInstruction,
  DEFAULT_ENABLED_SLASH_IDS,
  SLASH_COMMANDS,
} from "./slash-commands.ts";
import { isStudyInstruction } from "./study-commands.ts";

registerHooks({
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
const { ChatAnswer } = await import("../components/chat/ChatAnswer.tsx");
const { formatChatMessageBody } = await import("./chat-message-body.tsx");

const draw = (text, live = false) => renderToStaticMarkup(createElement(ChatAnswer, { text, live }));
const drawOld = (text) => renderToStaticMarkup(createElement("div", null, formatChatMessageBody(text)));

/** What a person reads: no tags, and formulas as one sign. */
const seen = (html) =>
  html
    .replace(/<span class="katex-mathml">.*?<\/math><\/span>/gs, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&");
const RAW = /\\|\*\*|\$|`|^\s*#|@@|\^|\{|\}/m;
const dirty = (html) => RAW.test(seen(html)) || /math-error/.test(html);

test("maths environments, bold italics and _italics_ are drawn without raw marks", () => {
  for (const text of [
    "So \\begin{aligned} a &= b \\\\ c &= d \\end{aligned}",
    "\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}",
    "This is ***very*** good",
    "This is _very_ good",
  ]) {
    assert.ok(!dirty(draw(text)), text);
    for (let i = 1; i < text.length; i += 1) {
      assert.ok(!/math-error|begin|&/.test(seen(draw(text.slice(0, i), true))), text.slice(0, i));
    }
  }
  assert.doesNotMatch(draw("one snake_case_ name"), /vt-chat-em/);
});

test("practice replies with small slips in their labels still fold the answers", () => {
  const hints = parsePracticeReply(
    "Problem 1: a\nHint 1: b\nHint 2: c\nAnswer: d\n\n---\n\nProblem 2: e\nHint 1: f\nAnswer: g",
  );
  assert.deepEqual(hints?.problems, [
    { number: "1", problem: "a", hint: "b\nc", answer: "d" },
    { number: "2", problem: "e", hint: "f", answer: "g" },
  ]);
  for (const first of ["1. **Problem 1:** Find x.", "**Problem 1** (Easy): Find x."]) {
    const reply = parsePracticeReply(`${first}\n**Hint:** a\n**Answer:** 2`);
    assert.equal(reply?.problems[0].problem, "Find x.", first);
    assert.equal(reply?.problems[0].answer, "2", first);
  }
});

const ANSWER = `## Why it works

The **chain rule** says \\(\\frac{dy}{dx} = \\frac{dy}{du}\\cdot\\frac{du}{dx}\\), so *each* step counts for 20% of it.

1. Take $u = x^2 + 1$ as the **inside part \\(u\\)**.
2. Then
   \\[ \\int_0^1 \\sqrt{u}\\,du = \\left[\\tfrac{2}{3}u^{3/2}\\right]_0^1 \\]
- Call \`diff(u)\` to check.

\\[
\\begin{aligned}
a &= \\frac{1}{2} \\\\
b &= x_{i+1}
\\end{aligned}
\\]

\`\`\`python
print(2 ** 3)
\`\`\`

Done.`;

const PRACTICE = `Problem 1: Find \\(\\frac{d}{dx} x^3\\).
Hint: Use the **power rule**.
Answer: \\(3x^2\\)

Problem 2: Work out
\\[ \\int_0^1 x^2 \\, dx \\]
Hint: Raise the power by one.
Answer: \\[ \\left[\\frac{x^3}{3}\\right]_0^1 = \\frac{1}{3} \\]
`;

function frames(text, step) {
  const out = [];
  for (let end = step; end < text.length; end += step) out.push(text.slice(0, end));
  return out;
}

test("no frame of a streamed answer shows a raw marker or an error", (t) => {
  for (const step of [1, 4]) {
    const all = [...frames(ANSWER, step), ...frames(PRACTICE, step)];
    // Code is allowed its own signs.
    const html = all.map((text) => draw(text, true).replace(/<pre.*?<\/pre>/gs, ""));
    const bad = all.filter((_, i) => dirty(html[i]));
    // The old renderer had no headings at all; leave that out of the count.
    const before = all.filter((text) => dirty(drawOld(text.replace(/^## ?/, "")).replace(/<pre.*?<\/pre>/gs, "")));
    t.diagnostic(
      `${step} chars a frame: before ${before.length}/${all.length}, after ${bad.length}/${all.length}`,
    );
    assert.deepEqual(bad.map((text) => text.slice(-30)), []);
    assert.ok(before.length > all.length / 4, "the measure sees the old problem");
  }
});

test("finished blocks stay the same while more text arrives", () => {
  let previous = [];
  for (const text of frames(ANSWER, 1)) {
    const now = splitAnswer(text, true);
    assert.deepEqual(now.slice(0, previous.length - 1), previous.slice(0, -1), text.slice(-30));
    previous = now;
  }
});

test("a finished answer has clean lists, headings, bold maths and percent signs", () => {
  const html = draw(ANSWER);
  assert.ok(!dirty(html.replace(/<pre.*?<\/pre>/gs, "")), seen(html));
  assert.match(html, /vt-answer__heading/);
  assert.match(html, /counts for 20% of it/);
  assert.match(html, /<strong[^>]*><span>inside part <\/span><span class="vt-chat-math"/);
  assert.match(html, /print\(2 \*\* 3\)/);
});

test("prices are not maths, and raw HTML stays text", () => {
  assert.equal(seen(draw("It costs $5 or $10 today.")), "It costs $5 or $10 today.");
  const html = draw("<img src=x onerror=alert(1)> \\(\\href{javascript:alert(1)}{x}\\)");
  assert.ok(!/<img|href=/.test(html), html);
});

test("an equation that never closes leaves the rest readable", () => {
  const html = draw("Start \\[ x^2 + \n\nThe next **paragraph** is fine.");
  assert.match(html, /The next /);
  assert.match(html, /<strong/);
  assert.equal(parseInline("a ** b").length, 1);
});

test("practice answers stay folded in every frame", () => {
  for (const text of frames(PRACTICE, 1)) {
    const outside = seen(draw(text, true).replace(/<details.*?<\/details>/gs, ""));
    assert.ok(!/hint|answer|power rule|Raise/i.test(outside), outside);
  }
  const html = draw(PRACTICE);
  assert.equal(html.match(/<details/g).length, 4);
  assert.ok(!/<details[^>]* open/.test(html));
});

test("practice replies are read in the shapes models write them", () => {
  const bold = "Here you go.\n\n### Problem 1 (easy)\nFind x.\n\n**Hint:** Halve it.\n\n**Answer: 4**";
  assert.deepEqual(parsePracticeReply(bold), {
    intro: "Here you go.",
    problems: [{ number: "1", problem: "Find x.", hint: "Halve it.", answer: "4" }],
  });
  const atEnd = parsePracticeReply("Problem 1: a\nProblem 2: b\nAnswer 1: c\nAnswer 2: d");
  assert.deepEqual(atEnd.problems.map((p) => p.answer), ["c", "d"]);
});

test("a badly formed practice reply is an ordinary message with nothing lost", () => {
  for (const text of ["Problem 1: Find x.\nHint: Halve it.", "Answer: 4", "The page is too short.", "Problem 1:\nAnswer: 4"]) {
    assert.equal(parsePracticeReply(text), null);
    const words = seen(draw(text));
    for (const line of text.split("\n")) assert.ok(words.includes(line), line);
  }
});

test("study commands are in the short menu and never ask for an edit", () => {
  assert.ok(DEFAULT_ENABLED_SLASH_IDS.length <= 8);
  for (const id of ["practice", "simpler"]) {
    assert.ok(DEFAULT_ENABLED_SLASH_IDS.includes(id));
    const command = SLASH_COMMANDS.find((c) => c.id === id);
    assert.ok(isStudyInstruction(command.instruction));
    assert.ok(!command.instruction.includes("@@@"));
    const built = buildSlashInstruction(`@vimothy /${id} only limits`);
    assert.ok(isStudyInstruction(built));
    assert.match(built, /only limits$/);
  }
  assert.equal(buildSlashInstruction("no command"), null);
});
