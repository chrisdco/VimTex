import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from "y-protocols/awareness";
import {
  INVITE_MS,
  LEAVE_GRACE_MS,
  LiveSession,
  POINT_MS,
} from "./live-session.ts";

/** A room in one process: every awareness and text change reaches everyone. */
function room(names, text = "one\n\\(x\\)\nthree") {
  const people = names.map((name, i) => {
    const doc = new Y.Doc();
    doc.clientID = i + 1;
    const awareness = new Awareness(doc);
    clearInterval(awareness._checkInterval);
    awareness.setLocalStateField("user", { name, color: "#aabbcc" });
    return { id: i + 1, doc, awareness, ytext: doc.getText("codemirror") };
  });
  const sent = [];
  for (const a of people) {
    a.awareness.on("update", ({ added, updated }, origin) => {
      if (origin !== "local") return;
      const update = encodeAwarenessUpdate(a.awareness, added.concat(updated));
      sent.push({ id: a.id, bytes: update.length });
      for (const b of people) {
        if (b !== a) applyAwarenessUpdate(b.awareness, update, "net");
      }
    });
    a.doc.on("update", (update, origin) => {
      if (origin === "net") return;
      for (const b of people) if (b !== a) Y.applyUpdate(b.doc, update, "net");
    });
  }
  people[0].ytext.insert(0, text);
  for (const p of people) {
    p.awareness.setLocalStateField("user", p.awareness.getLocalState().user);
    p.online = true;
    p.undo = new Y.UndoManager(p.ytext);
    p.live = new LiveSession({
      awareness: p.awareness,
      ytext: p.ytext,
      isConnected: () => p.online,
    });
    p.notices = [];
    p.live.onNotice((t) => p.notices.push(t));
  }
  for (const p of people) {
    p.awareness.setLocalStateField("user", { ...p.awareness.getLocalState().user, avatarUrl: null });
  }
  return { people, sent, leave: (gone) => {
    for (const p of people) {
      if (p !== gone) removeAwarenessStates(p.awareness, [gone.id], "net");
    }
  } };
}

test("a follower sees where the leader is, then stops", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const { people: [ann, bob] } = room(["Ann", "Bob"]);
  ann.live.setPlace(4, "scroll");
  assert.equal(ann.awareness.getLocalState().live, undefined, "quiet until watched");

  bob.live.follow(1);
  assert.equal(bob.live.getSnapshot().following.name, "Ann");
  assert.deepEqual(ann.live.getSnapshot().followers, [2]);
  assert.deepEqual(bob.live.getTarget(), { offset: 4, kind: "scroll" });

  t.mock.timers.tick(1000);
  ann.live.setPlace(10, "caret");
  assert.deepEqual(bob.live.getTarget(), { offset: 10, kind: "caret" });

  bob.live.stopFollowing();
  assert.equal(bob.live.getSnapshot().following, null);
  assert.equal(bob.live.getTarget(), null);
  assert.deepEqual(ann.live.getSnapshot().followers, []);
});

test("moving quickly sends few, small updates", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const { people: [ann, bob], sent } = room(["Ann", "Bob"]);
  bob.live.follow(1);
  sent.length = 0;
  for (let i = 0; i < 100; i += 1) {
    ann.live.setPlace(i % 15, "scroll");
    t.mock.timers.tick(10);
  }
  assert.ok(sent.length <= 8, `${sent.length} updates in a second`);
  assert.ok(Math.max(...sent.map((s) => s.bytes)) < 250);
});

test("someone who leaves is waited for, then let go", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const { people: [ann, bob], leave } = room(["Ann", "Bob"]);
  bob.live.follow(1);
  leave(ann);
  assert.equal(bob.live.getSnapshot().following.away, true);
  bob.online = false;
  t.mock.timers.tick(LEAVE_GRACE_MS);
  assert.ok(bob.live.getSnapshot().following, "we were the one offline");
  bob.online = true;
  t.mock.timers.tick(LEAVE_GRACE_MS);
  assert.equal(bob.live.getSnapshot().following, null);
  assert.deepEqual(bob.notices, ["Ann left, so you stopped following."]);
});

test("nobody can follow in a circle", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const { people: [ann, bob, cat] } = room(["Ann", "Bob", "Cat"]);
  bob.live.follow(1);
  ann.live.follow(2);
  assert.equal(ann.live.getSnapshot().following, null);
  assert.match(ann.notices[0], /Bob is following you/);
  // Following a follower goes to the person at the front.
  cat.live.follow(2);
  t.mock.timers.tick(1000);
  ann.live.setPlace(3, "scroll");
  assert.equal(cat.live.getTarget().offset, 3);
  assert.equal(cat.live.getSnapshot().following.via, "Ann");
  ann.live.follow(3);
  assert.equal(ann.live.getSnapshot().following, null);
});

test("two people following each other at once leaves one following", async () => {
  const { people: [ann, bob] } = room(["Ann", "Bob"]);
  // Bob's client has not heard about Ann yet, so its own check passes.
  bob.awareness.setLocalStateField("live", { f: 1 });
  bob.live.mine = { ...bob.live.mine, follow: 1 };
  bob.live.target = { person: { id: 1, name: "Ann", color: "#aabbcc" }, invited: null };
  ann.awareness.setLocalStateField("live", { f: 2 });
  await Promise.resolve();
  assert.equal(bob.live.getSnapshot().following, null);
  assert.match(bob.notices[0], /Ann started following you/);
});

test("an invitation waits for an answer and ends with the presenter", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const { people: [ann, bob, cat] } = room(["Ann", "Bob", "Cat"]);
  ann.live.startPresenting();
  assert.equal(bob.live.getSnapshot().invite.name, "Ann");
  assert.equal(bob.live.getSnapshot().following, null, "never on its own");

  bob.live.acceptInvite();
  assert.equal(bob.live.getSnapshot().invite, null);
  assert.equal(ann.live.getSnapshot().followers.length, 1);
  assert.equal(ann.live.getSnapshot().others, 2);

  cat.live.dismissInvite();
  assert.equal(cat.live.getSnapshot().invite, null);
  ann.live.stopPresenting();
  assert.equal(bob.live.getSnapshot().following, null);
  assert.deepEqual(bob.notices, ["Ann finished presenting."]);

  // Asking again at once does not nag the person who said no.
  ann.live.startPresenting();
  assert.equal(cat.live.getSnapshot().invite, null);
  assert.equal(bob.live.getSnapshot().invite.name, "Ann");
  t.mock.timers.tick(INVITE_MS);
  assert.equal(bob.live.getSnapshot().invite, null, "puts itself away");
  assert.deepEqual(bob.live.getSnapshot().presenters, [1]);
});

test("pointing shows for everyone for a moment, and again on repeat", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1e12 });
  const { people: [ann, bob] } = room(["Ann", "Bob"]);
  ann.live.point(4);
  const [first] = bob.live.getSnapshot().pointers;
  assert.deepEqual([first.name, first.offset, first.self], ["Ann", 4, false]);
  assert.equal(ann.live.getSnapshot().pointers[0].self, true);
  t.mock.timers.tick(1000);
  ann.live.point(4);
  assert.notEqual(bob.live.getSnapshot().pointers[0].n, first.n);
  t.mock.timers.tick(POINT_MS);
  assert.equal(bob.live.getSnapshot().pointers.length, 0);
  assert.equal(ann.awareness.getLocalState().live, null);
});

test("none of it touches the note or the undo history", () => {
  const { people } = room(["Ann", "Bob"]);
  const [ann, bob] = people;
  const before = people.map((p) => Y.encodeStateVector(p.doc));
  ann.live.startPresenting();
  bob.live.acceptInvite();
  ann.live.setPlace(5, "scroll");
  ann.live.point(4);
  bob.live.point(4);
  bob.live.stopFollowing();
  people.forEach((p, i) => {
    assert.deepEqual(Y.encodeStateVector(p.doc), before[i]);
    assert.equal(p.undo.undoStack.length, 0);
  });
});
