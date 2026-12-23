import assert from "node:assert/strict";
import test from "node:test";
import katex from "katex";
import { MAX_EQUATION_CHARS, TOO_LONG } from "./math-limits.ts";
import { renderMathToHtml, renderNoteToHtml } from "./render-note.ts";

const plain = (tex) =>
  katex.renderToString(tex, { displayMode: true, strict: "ignore", trust: false });

const HOSTILE = {
  "long body, many uses": `\\def\\a{${"x".repeat(5000)}}${"\\a".repeat(200)}`,
  "argument that doubles itself": "\\def\\a#1{\\a{#1#1}}\\a{x}",
  "argument copied many times": `\\def\\a#1{${"#1".repeat(200)}}\\a{\\a{\\a{x}}}`,
  "long argument copied": `\\def\\a#1{${"#1".repeat(500)}}\\a{${"x".repeat(5000)}}`,
  "expanded definition that doubles": `\\edef\\a{x}${"\\edef\\a{\\a\\a}".repeat(40)}\\a`,
  "nested definitions":
    "\\def\\a{xxxxxxxxxx}\\def\\b{\\a\\a\\a\\a\\a\\a\\a\\a\\a\\a}\\def\\c{\\b\\b\\b\\b\\b\\b\\b\\b\\b\\b}\\def\\d{\\c\\c\\c\\c\\c\\c\\c\\c\\c\\c}\\d\\d\\d",
  "renamed macro": "\\def\\a#1{\\b{#1#1}}\\let\\b\\a\\def\\a#1{\\b{#1#1}}\\let\\b\\a\\a{x}",
  "global and newcommand": "\\newcommand{\\a}[1]{\\a{#1#1#1}}{\\global\\let\\b\\a}\\b{x}",
  "plain but very long": "x".repeat(MAX_EQUATION_CHARS + 1),
};

for (const [name, tex] of Object.entries(HOSTILE)) {
  test(`stops quickly: ${name}`, { timeout: 5_000 }, () => {
    const started = performance.now();
    const { error } = renderMathToHtml(tex, true);
    // An endless loop would hang the test runner; the limit catches slow ones.
    assert.ok(performance.now() - started < 2_000);
    assert.ok(error);
  });
}

test("says the equation is too long", () => {
  assert.equal(renderMathToHtml(HOSTILE["argument that doubles itself"], true).error, TOO_LONG);
});

test("ordinary macros render exactly as KaTeX alone does", () => {
  for (const tex of [
    "\\newcommand{\\norm}[1]{\\left\\|#1\\right\\|}\\norm{x+\\norm{y}}",
    "\\def\\R{\\mathbb{R}}f:\\R^n\\to\\R",
    "\\newcommand{\\ip}[2]{\\langle #1,#2\\rangle}\\ip{u}{v}+\\ip{v}{u}",
    "\\def\\pair(#1,#2){[#2,#1]}\\pair(a,b)",
    "\\def\\f#1{\\def\\g##1{#1+##1}\\g{2}}\\f{1}",
    "\\let\\old\\alpha\\old+\\edef\\z{\\old}\\z",
    "\\frac{a}{b}\\bmod 7\\text{ ok }\\dots",
  ]) {
    const ours = renderMathToHtml(tex, true);
    assert.equal(ours.error, undefined, tex);
    assert.equal(ours.html, plain(tex), tex);
  }
});

test("a whole note of such equations stays quick", { timeout: 20_000 }, () => {
  const equation = (i, body) => `\\(\\def\\a#1{\\a{#1#1}}\\a{x_{${i}}}${body}\\)\n`;
  let note = "";
  for (let i = 0; note.length < 100_000; i += 1) note += equation(i, "");
  const started = performance.now();
  renderNoteToHtml(note);
  assert.ok(performance.now() - started < 5_000);
});
