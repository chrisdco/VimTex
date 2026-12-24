import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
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

test("a real cursor stays, and one the editor can't resolve goes", () => {
  const doc = new Y.Doc();
  const text = doc.getText("codemirror");
  text.insert(0, "abc");
  const id = { client: doc.clientID, clock: 0 };
  const clean = (anchor) => {
    const state = JSON.parse(JSON.stringify({ cursor: { anchor, head: anchor } }));
    cleanAwarenessUser(state);
    return state.cursor?.anchor;
  };
  for (const index of [0, 2, 3]) {
    const place = clean(Y.createRelativePositionFromTypeIndex(text, index));
    assert.equal(Y.createAbsolutePositionFromRelativePosition(place, doc).index, index);
  }
  const end = { type: null, tname: "codemirror", item: null, assoc: 0 };
  assert.ok(clean(end));
  for (const bad of [
    {},
    "x",
    5,
    { ...end, tname: null },
    { ...end, tname: "other" },
    { ...end, item: {} },
    { ...end, item: { ...id, clock: -1 } },
    { ...end, item: { ...id, clock: 0.5 } },
    { tname: "codemirror" },
  ]) {
    assert.equal(clean(bad), undefined, JSON.stringify(bad));
  }
});
