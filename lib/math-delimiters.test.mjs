import assert from "node:assert/strict";
import test from "node:test";
import {
  markdownDollarsToVimtex,
  texDollarsToVimtex,
  vimtexToMarkdownDollars,
} from "./math-delimiters.ts";

test("converts dollar math to VimTex delimiters", () => {
  assert.equal(
    markdownDollarsToVimtex("see $x^2$ and $$E=mc^2$$"),
    "see \\(x^2\\) and \\[E=mc^2\\]",
  );
});

test("preserves escaped dollars", () => {
  assert.equal(markdownDollarsToVimtex("cost is \\$5"), "cost is \\$5");
});

test("leaves VimTex delimiters alone", () => {
  assert.equal(
    markdownDollarsToVimtex("\\(a\\) and \\[b\\]"),
    "\\(a\\) and \\[b\\]",
  );
});

test("converts VimTex delimiters to Markdown dollars", () => {
  assert.equal(
    vimtexToMarkdownDollars("see \\(x^2\\) and \\[E=mc^2\\]"),
    "see $x^2$ and $$E=mc^2$$",
  );
});

test("round-trips explicit math", () => {
  const src = "prose \\(a+b\\) and \\[c\\]\n";
  assert.equal(markdownDollarsToVimtex(vimtexToMarkdownDollars(src)), src);
});

test("leaves unmatched dollars alone", () => {
  assert.equal(markdownDollarsToVimtex("cost $5"), "cost $5");
});

test("prices, code and escapes are not converted", () => {
  for (const text of [
    "it costs $5 and $10",
    "cost \\$5 and \\$6",
    "`$x$`",
    "```\n$x$\n```",
  ]) {
    assert.equal(markdownDollarsToVimtex(text), text);
  }
});

test("a LaTeX file may space its dollars", () => {
  assert.equal(texDollarsToVimtex("see $ x $"), "see \\( x \\)");
  assert.equal(markdownDollarsToVimtex("see $ x $"), "see $ x $");
});

test("a price in the Markdown file cannot close an equation", () => {
  const md = vimtexToMarkdownDollars("costs $5 and \\( x \\) and $y$, `a$b`");
  assert.equal(md, "costs \\$5 and $x$ and $y$, `a$b`");
  assert.equal(
    markdownDollarsToVimtex(md),
    "costs \\$5 and \\(x\\) and \\(y\\), `a$b`",
  );
});
