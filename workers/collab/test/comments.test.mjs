import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as Y from "yjs";
import {
  createRoomAwareness,
  createRoomDoc,
  encodeDocUpdate,
  handleIncoming,
  restoreCodemirror,
} from "../src/yjs-protocol.ts";

function roomWithComment() {
  const doc = createRoomDoc();
  doc.getText("codemirror").insert(0, "x = 2");
  doc.getMap("comments").set("thread1/m/one123", { text: "Why?" });
  return doc;
}

describe("comments in the room's document", () => {
  it("restoring a version replaces the text only", () => {
    const doc = roomWithComment();
    restoreCodemirror(doc, "older");
    assert.equal(doc.getText("codemirror").toString(), "older");
    assert.equal(doc.getMap("comments").size, 1);
  });

  it("takes a comment from an editor and none from a view-only person", () => {
    const doc = roomWithComment();
    const awareness = createRoomAwareness();
    const send = (role, id) => {
      const peer = new Y.Doc();
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
      peer.getMap("comments").set(`thread1/m/${id}`, { text: "New" });
      handleIncoming(() => doc, awareness, encodeDocUpdate(Y.encodeStateAsUpdate(peer)), role);
      return doc.getMap("comments").has(`thread1/m/${id}`);
    };
    assert.equal(send("view", "guest1"), false);
    assert.equal(send("edit", "editor"), true);
    awareness.destroy();
  });
});
