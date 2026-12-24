import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEmbedCode,
  buildEmbedUrl,
  buildViewUrl,
  parseEmbedLink,
  withoutEditKey,
} from "./embed-link.ts";

const ORIGIN = "https://vimtex.example";
const TOKEN = "abcDEF123_-xyz4567890Z";

test("the view token travels in the fragment, never the query", () => {
  const url = new URL(buildEmbedUrl(ORIGIN, "room1234", TOKEN, "dark"));
  assert.equal(url.pathname, "/embed");
  assert.equal(url.search, "?room=room1234&theme=dark");
  assert.equal(url.hash, `#view=${TOKEN}`);
  assert.equal(new URL(buildViewUrl(ORIGIN, "room1234", TOKEN)).search, "?room=room1234");
});

test("a built link parses back", () => {
  assert.deepEqual(parseEmbedLink(buildEmbedUrl(ORIGIN, "room1234", TOKEN, "light")), {
    roomId: "room1234",
    viewToken: TOKEN,
    theme: "light",
    hadEditKey: false,
  });
});

test("a view token in the query is not accepted", () => {
  const parsed = parseEmbedLink(`${ORIGIN}/embed?room=room1234&view=${TOKEN}`);
  assert.equal(parsed.viewToken, null);
});

test("edit keys are reported and removed, never returned", () => {
  for (const href of [
    `${ORIGIN}/embed?room=room1234#edit=secret-key-1`,
    `${ORIGIN}/embed?room=room1234&edit=secret-key-1#view=${TOKEN}`,
  ]) {
    const parsed = parseEmbedLink(href);
    assert.equal(parsed.hadEditKey, true);
    assert.ok(!JSON.stringify(parsed).includes("secret-key-1"));
    assert.ok(!withoutEditKey(href).includes("secret-key-1"));
  }
  assert.ok(
    withoutEditKey(`${ORIGIN}/embed?room=room1234#view=${TOKEN}&edit=x`).endsWith(
      `#view=${TOKEN}`,
    ),
  );
});

test("bad rooms, tokens and themes fall back safely", () => {
  const parsed = parseEmbedLink(
    `${ORIGIN}/embed?room=../../api&theme=neon#view=${encodeURIComponent('"><script>')}`,
  );
  assert.deepEqual(parsed, {
    roomId: null,
    viewToken: null,
    theme: "auto",
    hadEditKey: false,
  });
});

test("iframe code escapes the address", () => {
  const code = buildEmbedCode(`${ORIGIN}/embed?a=1&b="><script>`, 400);
  assert.match(code, /^<iframe src="[^"]*" title="VimTex note" /);
  assert.ok(code.includes("a=1&amp;b=&quot;&gt;&lt;script&gt;"));
  assert.ok(code.includes('height="400"'));
});
