import assert from "node:assert/strict";
import test from "node:test";
import { isRoomChatMessage } from "./room-chat.ts";

const message = {
  id: "m1",
  clientId: 7,
  authorName: "Ann",
  authorColor: "#ff7a17",
  role: "ai",
  text: "hi",
  mentionAi: false,
  createdAt: 1,
  documentEdit: null,
  model: "m",
  provider: "p",
  keySource: null,
  usage: { inputTokens: 1 },
  replyTo: { id: "m0", authorName: "Bob", preview: "hey" },
};

test("messages this app writes are shown", () => {
  assert.equal(isRoomChatMessage(message), true);
  assert.equal(isRoomChatMessage({ id: "old", text: "few fields" }), true);
});

test("entries with a field of the wrong type are not shown", () => {
  for (const bad of [
    null,
    "text",
    { id: "x" },
    { ...message, authorName: { a: 1 } },
    { ...message, model: { a: 1 } },
    { ...message, createdAt: "now" },
    { ...message, usage: "many" },
    { ...message, replyTo: { id: "m0", authorName: {}, preview: "" } },
  ]) {
    assert.equal(isRoomChatMessage(bad), false, JSON.stringify(bad));
  }
});
