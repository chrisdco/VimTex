import assert from "node:assert/strict";
import { test } from "node:test";
import { contentPolicy } from "./content-policy.ts";

const rule = (policy, name) => policy.split("; ").find((r) => r.startsWith(`${name} `)) ?? "";

test("a page talks only to itself, its rooms and the human check", () => {
  const policy = contentPolicy("wss://rooms.test", false);
  assert.equal(
    rule(policy, "connect-src"),
    "connect-src 'self' data: blob: wss://rooms.test https://rooms.test https://challenges.cloudflare.com",
  );
  assert.doesNotMatch(policy, /'unsafe-eval'/);
  assert.doesNotMatch(rule(policy, "script-src"), /\*|https:(\s|$)|data:/);
});

test("without a room server, sockets go to the page's own host", () => {
  assert.match(rule(contentPolicy(null, false), "connect-src"), / wss: /);
});

test("the dev server may use eval, which React needs there", () => {
  assert.match(rule(contentPolicy(null, true), "script-src"), /'unsafe-eval'/);
});
