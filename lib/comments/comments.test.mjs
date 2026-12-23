import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as Y from "yjs";
import { applyTextDiff } from "../merge-text-edit.ts";
import { anchorAt, findWords, rangeOf } from "./anchor.ts";
import {
  anchorKey,
  MAX_MESSAGES,
  MAX_TEXT,
  MAX_THREADS,
  messageKey,
  readThreads,
  resolvedKey,
} from "./entries.ts";
import { commentsAsText, CommentStore, nextThread, threadAt } from "./store.ts";

const NOTE = "Let x be real.\n\\[ x^2 = 4 \\]\nSo x = 2 or x = -2.\nDone.";

/** One browser: a document, its undo and its comments. */
function browser(name, { text, from, readOnly = false } = {}) {
  const doc = new Y.Doc();
  if (from) Y.applyUpdate(doc, Y.encodeStateAsUpdate(from.doc));
  const ytext = doc.getText("codemirror");
  if (text) ytext.insert(0, text);
  const undo = new Y.UndoManager(ytext);
  const map = doc.getMap("comments");
  const store = new CommentStore({ ytext, map, readOnly, me: `me-${name}` });
  const stop = store.subscribe(() => {});
  return { name, doc, ytext, undo, map, store, stop };
}

function sync(...all) {
  for (const a of all) {
    for (const b of all) if (a !== b) Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));
  }
  for (const b of all) b.store.refresh();
}

function comment(b, words, text = "Why?") {
  const from = b.ytext.toString().indexOf(words);
  assert.equal(b.store.startDraft({ from, to: from + words.length }), null);
  b.store.setDraftText(text);
  assert.equal(b.store.saveDraft(b.name), null);
  return b.store.getSnapshot().activeId;
}

const only = (b) => b.store.getSnapshot().threads[0];
const textOf = (b, t = only(b)) =>
  t.range && b.ytext.toString().slice(t.range.from, t.range.to);

describe("comments stay with their text", () => {
  it("through edits before, after, at the edges and inside, by anyone", () => {
    const ada = browser("Ada", { text: NOTE });
    const bob = browser("Bob", { from: ada });
    comment(ada, "x^2 = 4");
    sync(ada, bob);
    bob.ytext.insert(0, "Problem 1.\n");
    const at = bob.ytext.toString().indexOf("x^2 = 4");
    bob.ytext.insert(at + 7, " + 0");
    bob.ytext.insert(at, "1 \\cdot ");
    ada.ytext.insert(ada.ytext.toString().indexOf("= 4"), "+ y ");
    sync(ada, bob);
    for (const b of [ada, bob]) {
      assert.equal(textOf(b), "x^2 + y = 4");
      assert.equal(only(b).line, 3);
      b.stop();
    }
  });

  it("the part that is left keeps the comment", () => {
    const ada = browser("Ada", { text: NOTE });
    comment(ada, "x = 2 or x = -2");
    ada.ytext.delete(ada.ytext.toString().indexOf("x = 2 or"), 9);
    ada.store.refresh();
    assert.equal(textOf(ada), "x = -2");
    ada.stop();
  });
});

describe("when the commented text goes away", () => {
  it("the thread stays, and undo ties it back for everyone", () => {
    const ada = browser("Ada", { text: NOTE });
    const bob = browser("Bob", { from: ada });
    comment(ada, "x^2 = 4", "Is this given?");
    sync(ada, bob);
    // Edited first, so the words no longer read as when it was written.
    const at = ada.ytext.toString().indexOf("x^2 = 4");
    ada.ytext.insert(at + 3, " + 1");
    ada.store.refresh();
    ada.undo.stopCapturing();
    ada.ytext.delete(at - 3, 17);
    ada.store.refresh();
    sync(ada, bob);
    for (const b of [ada, bob]) {
      assert.equal(only(b).range, null);
      assert.equal(only(b).line, null);
      assert.equal(only(b).quote, "x^2 + 1 = 4");
      assert.equal(only(b).messages[0].text, "Is this given?");
    }
    ada.undo.undo();
    ada.store.refresh();
    sync(ada, bob);
    assert.equal(textOf(ada), "x^2 + 1 = 4");
    assert.equal(textOf(bob), "x^2 + 1 = 4");
    // Tied to the new characters, not only found by its words.
    assert.ok(rangeOf(bob.ytext, only(bob).anchor));
    ada.stop();
    bob.stop();
  });

  it("deleting it a letter at a time still remembers all of it", () => {
    const ada = browser("Ada", { text: "aa\nx = 2 holds\nbb" });
    comment(ada, "x = 2 holds");
    for (let n = 11; n > 0; n -= 1) {
      ada.ytext.delete(3 + n - 1, 1);
      ada.store.refresh();
    }
    assert.equal(only(ada).range, null);
    assert.equal(only(ada).quote, "x = 2 holds");
    ada.stop();
  });

  it("a moved line keeps its comment", () => {
    const ada = browser("Ada", { text: "first\nx = 2\nthird\nfourth" });
    comment(ada, "x = 2");
    ada.ytext.delete(6, 6);
    ada.store.refresh();
    assert.equal(only(ada).range, null);
    ada.ytext.insert(12, "x = 2\n");
    ada.store.refresh();
    assert.equal(textOf(ada), "x = 2");
    ada.stop();
  });

  it("does not jump to other text that happens to read the same", () => {
    const ada = browser("Ada", { text: "Take x here.\nAnd then x there." });
    comment(ada, "x");
    ada.ytext.delete(0, 13);
    ada.store.refresh();
    assert.equal(only(ada).range, null);
    assert.equal(
      findWords("a = b\na = b", { quote: "a = b", before: "", after: "" }),
      null,
    );
    ada.stop();
  });
});

describe("undo, versions and copies", () => {
  it("undoing text leaves comments alone, and undo never removes a comment", () => {
    const ada = browser("Ada", { text: NOTE });
    ada.ytext.insert(NOTE.length, " End.");
    comment(ada, "x^2 = 4");
    assert.equal(ada.undo.undoStack.length, 1);
    ada.undo.undo();
    assert.equal(ada.ytext.toString(), NOTE);
    ada.undo.undo();
    ada.store.refresh();
    assert.equal(only(ada).messages.length, 1);
    ada.stop();
  });

  it("restoring a version keeps today's comments and ties what still fits", () => {
    const ada = browser("Ada", { text: NOTE });
    comment(ada, "x^2 = 4", "old text");
    ada.ytext.insert(ada.ytext.length, "\nA newer closing remark.");
    comment(ada, "A newer closing remark.", "new text");
    // Both servers restore like this: everything out, the old text in.
    const server = new Y.Doc();
    Y.applyUpdate(server, Y.encodeStateAsUpdate(ada.doc));
    const live = server.getText("codemirror");
    live.delete(0, live.length);
    live.insert(0, NOTE);
    Y.applyUpdate(ada.doc, Y.encodeStateAsUpdate(server));
    ada.store.refresh();
    const [tied, loose] = ada.store.getSnapshot().threads;
    assert.equal(textOf(ada, tied), "x^2 = 4");
    assert.equal(loose.range, null);
    assert.equal(loose.messages[0].text, "new text");
    // After a moment one browser ties it to the restored characters, so it
    // follows edits again.
    ada.store.refresh(true);
    ada.ytext.insert(ada.ytext.toString().indexOf("= 4"), "+ 0 ");
    ada.store.refresh();
    assert.equal(textOf(ada), "x^2 + 0 = 4");
    ada.stop();
  });

  it("replacing the note with an edited copy keeps comments on kept text", () => {
    const ada = browser("Ada", { text: NOTE });
    comment(ada, "x^2 = 4");
    applyTextDiff(ada.ytext, NOTE.replace("Let x be real.", "Let $x$ be a real number."));
    ada.store.refresh();
    assert.equal(textOf(ada), "x^2 = 4");
    ada.stop();
  });
});

describe("talking", () => {
  it("replies written at the same moment are both kept, in order", () => {
    const ada = browser("Ada", { text: NOTE });
    const bob = browser("Bob", { from: ada });
    const id = comment(ada, "x^2 = 4");
    sync(ada, bob);
    ada.store.setResolved(id, true, "Ada");
    assert.equal(only(ada).resolved.name, "Ada");
    ada.store.reply(id, "Ada", "One");
    bob.store.reply(id, "Bob", "Two");
    sync(ada, bob);
    assert.equal(only(ada).messages.length, 3);
    assert.deepEqual(only(ada).messages, only(bob).messages);
    assert.equal(only(ada).resolved, null, "a reply reopens it");
    ada.stop();
    bob.stop();
  });

  it("only your own messages can be edited or deleted one by one", () => {
    const ada = browser("Ada", { text: NOTE });
    const bob = browser("Bob", { from: ada });
    const id = comment(ada, "x^2 = 4", "First");
    sync(ada, bob);
    const first = only(bob).messages[0];
    bob.store.edit(id, first, "Changed");
    bob.store.deleteMessage(id, first);
    assert.equal(only(bob).messages[0].text, "First");
    ada.store.edit(id, first, "Better");
    assert.equal(only(ada).messages[0].text, "Better");
    assert.ok(only(ada).messages[0].editedAt);
    ada.store.deleteMessage(id, only(ada).messages[0]);
    assert.equal(ada.map.size, 0);
    ada.stop();
    bob.stop();
  });

  it("a view-only person changes nothing", () => {
    const ada = browser("Ada", { text: NOTE });
    const id = comment(ada, "x^2 = 4");
    const eve = browser("Eve", { from: ada, readOnly: true });
    assert.match(eve.store.startDraft({ from: 0, to: 3 }), /view-only/);
    eve.store.reply(id, "Eve", "Hello");
    eve.store.setResolved(id, true, "Eve");
    eve.store.deleteThread(id);
    assert.equal(only(eve).messages.length, 1);
    assert.equal(only(eve).resolved, null);
    ada.stop();
    eve.stop();
  });

  it("next and previous go round, and skip resolved ones", () => {
    const ada = browser("Ada", { text: NOTE });
    const last = comment(ada, "Done.");
    const middle = comment(ada, "x^2 = 4");
    const first = comment(ada, "Let x");
    const { threads } = ada.store.getSnapshot();
    assert.deepEqual(threads.map((t) => t.id), [first, middle, last]);
    assert.equal(nextThread(threads, 0).id, middle);
    assert.equal(nextThread(threads, 999).id, first);
    assert.equal(nextThread(threads, 0, true).id, last);
    ada.store.setResolved(middle, true, "Ada");
    const now = ada.store.getSnapshot().threads;
    assert.equal(nextThread(now, 0).id, last);
    assert.equal(threadAt(now, 2).id, first);
    assert.equal(threadAt(now, 20), null);
    const text = commentsAsText(now);
    assert.match(text, /^Line 1\n> Let x\nAda \(/);
    assert.doesNotMatch(text, /x\^2/);
    ada.stop();
  });
});

describe("anything can be in the document", () => {
  const ytext = new Y.Doc().getText("codemirror");
  ytext.insert(0, NOTE);
  const anchor = anchorAt(ytext, 0, 5);
  const message = { by: "x", name: "Ada", text: "Hi", at: 1 };

  it("skips what is malformed and keeps the rest", () => {
    const map = new Y.Doc().getMap("comments");
    map.set(anchorKey("good01"), anchor);
    map.set(messageKey("good01", "aaaaaa"), { ...message, name: "A\u202eda\n<b>" });
    map.set(messageKey("good01", "bbbbbb"), { ...message, text: { html: "x" } });
    map.set(messageKey("good01", "cccccc"), { ...message, text: "x".repeat(MAX_TEXT + 1) });
    map.set(messageKey("good01", "dddddd"), { ...message, at: "soon" });
    map.set(messageKey("good01", "eeeeee"), new Y.Text("nested"));
    map.set(resolvedKey("good01"), "yes");
    for (const [id, bad] of [
      ["bad001", null],
      ["bad002", { ...anchor, first: [-1, 0] }],
      ["bad003", { ...anchor, last: "end" }],
      ["bad004", { ...anchor, quote: 5 }],
      ["bad005", { ...anchor, quote: "x".repeat(9_999) }],
    ]) {
      map.set(anchorKey(id), bad);
      map.set(messageKey(id, "aaaaaa"), message);
    }
    map.set(anchorKey("empty1"), anchor);
    map.set("__proto__", { polluted: true });
    map.set("no such/key", 1);
    const threads = readThreads(map);
    assert.deepEqual(threads.map((t) => t.id), ["good01"]);
    assert.deepEqual(threads[0].messages.map((m) => m.name), ["A da <b>"]);
    assert.equal(threads[0].resolved, null);
  });

  it("ids that point outside the note are simply not found", () => {
    const doc = new Y.Doc();
    const text = doc.getText("codemirror");
    text.insert(0, "abc");
    doc.getArray("chat").push(["one", "two"]);
    const chat = [doc.clientID, 3];
    assert.equal(rangeOf(text, { ...anchor, first: chat, last: chat }), null);
    assert.equal(rangeOf(text, { ...anchor, first: [7, 7], last: [7, 7] }), null);
  });

  it("limits are explained when writing and applied when reading", () => {
    const ada = browser("Ada", { text: NOTE });
    const id = comment(ada, "Let x");
    ada.doc.transact(() => {
      for (let i = 1; i < MAX_MESSAGES; i += 1) {
        ada.map.set(messageKey(id, `msg${1000 + i}`), message);
      }
      for (let i = 1; i < MAX_THREADS; i += 1) {
        ada.map.set(anchorKey(`thr${1000 + i}`), anchor);
        ada.map.set(messageKey(`thr${1000 + i}`, "aaaaaa"), message);
      }
    });
    assert.match(ada.store.reply(id, "Ada", "More"), /50 messages/);
    ada.store.startDraft({ from: 0, to: 3 });
    ada.store.setDraftText("One more");
    assert.match(ada.store.saveDraft("Ada"), /200 comments/);
    assert.equal(ada.store.getSnapshot().draft.text, "One more", "the draft is kept");
    ada.doc.transact(() => {
      for (let i = 0; i < 2_000; i += 1) {
        ada.map.set(anchorKey(`flood${1000 + i}`), anchor);
        ada.map.set(messageKey(`flood${1000 + i}`, "aaaaaa"), message);
        ada.map.set(messageKey(id, `flood${1000 + i}`), message);
      }
    });
    const threads = readThreads(ada.map);
    assert.equal(threads.length, MAX_THREADS * 2);
    assert.ok(threads.every((t) => t.messages.length <= MAX_MESSAGES * 2));
    ada.stop();
  });

  it("a long selection and an empty one are refused", () => {
    const ada = browser("Ada", { text: `   \n${"x".repeat(3_000)}` });
    assert.match(ada.store.startDraft({ from: 4, to: 3_000 }), /Select less/);
    assert.match(ada.store.startDraft({ from: 0, to: 2 }), /Select some/);
    ada.stop();
  });
});
