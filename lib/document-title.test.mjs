import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveDocumentTitle } from "./document-title.ts";

test("heading markers are dropped from derived titles", () => {
  assert.equal(deriveDocumentTitle("# VimTex\n\nBody"), "VimTex");
  assert.equal(deriveDocumentTitle("  ## Problem set 3"), "Problem set 3");
});

test("a bare # line without a heading space is kept", () => {
  assert.equal(deriveDocumentTitle("#hashtag"), "#hashtag");
});

test("\\title wins over the first line", () => {
  assert.equal(deriveDocumentTitle("# Notes\n\\title{Real title}"), "Real title");
});
