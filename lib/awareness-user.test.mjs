import assert from "node:assert/strict";
import test from "node:test";
import { avatarUrlFor } from "./avatars.ts";
import { cleanAwarenessUser } from "./awareness-user.ts";

test("a normal peer is left alone", () => {
  const user = {
    name: "Ann",
    color: "#ff7a17",
    colorLight: "#ff7a1733",
    avatarUrl: avatarUrlFor("seed"),
  };
  const state = { user: { ...user }, cursor: null };
  cleanAwarenessUser(state);
  assert.deepEqual(state, { user, cursor: null });
});

test("styles, foreign images and long names from a peer are dropped", () => {
  const state = {
    user: {
      name: "x".repeat(5_000),
      color: "red;position:fixed;inset:0",
      colorLight: "url(https://example.com/x.png)",
      avatarUrl: "https://example.com/x.png",
    },
  };
  cleanAwarenessUser(state);
  assert.equal(state.user.name.length, 32);
  assert.match(state.user.color, /^#[0-9a-f]{6}$/);
  assert.match(state.user.colorLight, /^#[0-9a-f]{8}$/);
  assert.equal(state.user.avatarUrl, null);
});

test("states without a usable user do not throw", () => {
  for (const state of [undefined, null, {}, { user: null }, { user: "x" }]) {
    cleanAwarenessUser(state);
  }
});
