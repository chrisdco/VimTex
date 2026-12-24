import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as Y from "yjs";
import { clearUnsent, loadUnsent, saveUnsent } from "./unsent-edits.ts";

const store = new Map();
let full = false;
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => {
    if (full) throw new Error("QuotaExceededError");
    store.set(k, v);
  },
  removeItem: (k) => store.delete(k),
};
beforeEach(() => {
  store.clear();
  full = false;
});

test("kept edits merge with what others wrote, without doubling or overwriting", () => {
  const server = new Y.Doc();
  server.getText("codemirror").insert(0, "start");
  const mine = new Y.Doc();
  Y.applyUpdate(mine, Y.encodeStateAsUpdate(server));
  mine.getText("codemirror").insert(5, " mine");
  assert.equal(saveUnsent("room", mine), true);

  server.getText("codemirror").insert(0, "theirs ");
  const back = new Y.Doc();
  Y.applyUpdate(back, loadUnsent("room").update);
  Y.applyUpdate(server, Y.encodeStateAsUpdate(back));
  Y.applyUpdate(server, loadUnsent("room").update);
  assert.equal(server.getText("codemirror").toString(), "theirs start mine");
});

test("a long note with symbols survives; a sent copy is marked", () => {
  const doc = new Y.Doc();
  const text = "∮ é 😀 ".repeat(20_000);
  doc.getText("codemirror").insert(0, text);
  saveUnsent("room", doc, true);
  assert.equal(loadUnsent("room").text, text);
  assert.equal(loadUnsent("room").sent, true);
  clearUnsent("room");
  assert.equal(loadUnsent("room"), null);
});

test("a full or damaged store is reported, never thrown", () => {
  full = true;
  assert.equal(saveUnsent("room", new Y.Doc()), false);
  store.set("vimtex:unsent:room", "{oops");
  assert.equal(loadUnsent("room"), null);
});
