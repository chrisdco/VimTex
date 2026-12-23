import assert from "node:assert/strict";
import test from "node:test";
import {
  buildNewNoteUrl,
  cleanTitle,
  NEW_NOTE_MAX_BYTES,
  NEW_NOTE_TITLE_MAX,
  parseNewNoteLink,
} from "./new-note-link.ts";

const parse = (note) =>
  parseNewNoteLink(new URL(buildNewNoteUrl("https://vimtex.example", note)).hash);

test("text survives the round trip", () => {
  const tex = "a + b & c = 50\\% #1\n\\[\\int_0^1 x^2\\,dx\\]\nπ 🙂\n";
  const link = parse({ tex });
  assert.equal(link.ok, true);
  assert.equal(link.content, tex);
});

test("content is only ever in the fragment", () => {
  const url = new URL(
    buildNewNoteUrl("https://vimtex.example", { tex: "secret", title: "T" }),
  );
  assert.equal(url.pathname + url.search, "/new");
});

test("form-encoded links (URLSearchParams) work too", () => {
  const hash = new URLSearchParams({ title: "My note", tex: "a + b" });
  assert.equal(parseNewNoteLink(`#${hash}`).content, "# My note\n\na + b\n");
});

test("the title becomes a heading unless the text has its own", () => {
  assert.equal(parse({ tex: "x", title: "Limits" }).content, "# Limits\n\nx\n");
  assert.equal(parse({ tex: "# Own\nx", title: "Limits" }).content, "# Own\nx\n");
  assert.equal(
    parse({ tex: "\\title{Own}\nx", title: "Limits" }).content,
    "\\title{Own}\nx\n",
  );
});

test("titles are one short line without control or direction marks", () => {
  assert.equal(cleanTitle("a\n# b\u202e\u0000  c"), "a # b c");
  assert.equal(Array.from(cleanTitle("🙂".repeat(500))).length, NEW_NOTE_TITLE_MAX);
});

test("control characters are dropped, tabs and newlines kept", () => {
  assert.equal(parse({ tex: "a\u0000\u001b[31m\tb\r\nc" }).content, "a[31m\tb\nc\n");
});

test("LaTeX documents and dollar maths follow the file import rules", () => {
  assert.equal(
    parse({ tex: "\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}" })
      .content,
    "Hi\n",
  );
  const dollars = parse({ tex: "So $x^2$ holds" });
  assert.equal(dollars.content, "So \\(x^2\\) holds\n");
  assert.equal(dollars.convertedDollarMath, true);
});

test("empty, damaged and oversized links are refused", () => {
  assert.deepEqual(parseNewNoteLink(""), { ok: false, reason: "empty" });
  assert.deepEqual(parseNewNoteLink("#tex=%20%0A"), { ok: false, reason: "empty" });
  assert.deepEqual(parseNewNoteLink("#tex=100%"), { ok: false, reason: "damaged" });
  assert.deepEqual(parseNewNoteLink("#tex=%ff"), { ok: false, reason: "damaged" });
  assert.equal(parse({ tex: "a".repeat(NEW_NOTE_MAX_BYTES) }).ok, true);
  assert.deepEqual(parse({ tex: "a".repeat(NEW_NOTE_MAX_BYTES + 1) }), {
    ok: false,
    reason: "too_large",
  });
  // The limit counts bytes, not characters.
  assert.equal(parse({ tex: "π".repeat(NEW_NOTE_MAX_BYTES / 2 + 1) }).reason, "too_large");
  assert.equal(parseNewNoteLink(`#tex=${"%41".repeat(200_000)}`).reason, "too_large");
});
