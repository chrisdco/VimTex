import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import {
  EMPTY_LIVE,
  givesWay,
  interpolate,
  offsetOf,
  placeAt,
  readLive,
  readingHeight,
  resolveLeader,
  scrollTopFor,
  writeLive,
} from "./live-follow.ts";

function note(text) {
  const doc = new Y.Doc();
  const ytext = doc.getText("codemirror");
  ytext.insert(0, text);
  return { doc, ytext };
}

test("a live state survives the wire and stays small", () => {
  const { ytext } = note("one\ntwo");
  const live = {
    at: placeAt(ytext, 4, "caret"),
    follow: 7,
    present: 3,
    point: { at: placeAt(ytext, 0, "caret"), n: 9 },
  };
  const wire = JSON.stringify(writeLive(live));
  assert.ok(wire.length < 200, wire);
  assert.deepEqual(readLive({ live: JSON.parse(wire) }), live);
  assert.equal(writeLive(EMPTY_LIVE), null);
});

test("anything odd from a peer is dropped", () => {
  const bad = [
    undefined,
    null,
    "x",
    { live: "x" },
    { live: [] },
    { live: { at: { i: ["1", 2], k: 1 }, f: "7", p: -1, pt: 5 } },
    { live: { at: { i: [1, 2, 3] }, f: 1.5, p: NaN, pt: { i: [1, 2] } } },
    { live: { at: { i: [-1, 2] }, f: {}, p: 1e300, pt: { i: [1, 2], n: "x" } } },
  ];
  for (const state of bad) assert.deepEqual(readLive(state), EMPTY_LIVE);
});

test("a place moves with the text around it", () => {
  const { ytext } = note("alpha\nbeta");
  const place = placeAt(ytext, 6, "scroll");
  ytext.insert(0, "new line\n");
  assert.equal(offsetOf(ytext, place), 15);
  ytext.delete(0, 9);
  assert.equal(offsetOf(ytext, place), 6);
  assert.equal(offsetOf(ytext, placeAt(ytext, 999, "scroll")), 10);
});

test("a place this copy cannot know gives null, never an error", () => {
  const { doc, ytext } = note("abc");
  assert.equal(offsetOf(ytext, { item: [doc.clientID, 500], kind: "caret" }), null);
  assert.equal(offsetOf(ytext, { item: [12345, 0], kind: "caret" }), null);
  const chat = doc.getArray("chat");
  chat.push(["hi"]);
  assert.equal(offsetOf(ytext, { item: [doc.clientID, 3], kind: "caret" }), null);
});

test("following someone who follows leads to the front, and circles show", () => {
  const follows = (map) => (id) => map[id] ?? null;
  assert.deepEqual(resolveLeader(1, 2, follows({ 2: 3 })), {
    leader: 3,
    circle: null,
  });
  assert.deepEqual(resolveLeader(1, 2, follows({ 2: 3, 3: 1 })).circle, [1, 2, 3]);
  // Two others going round without us: stay with the one we picked.
  assert.deepEqual(resolveLeader(1, 2, follows({ 2: 3, 3: 2 })), {
    leader: 2,
    circle: null,
  });
  const members = [4, 9, 2];
  assert.equal(members.filter((id) => givesWay(id, members)).length, 1);
});

test("both ends of a note line up between panes of different heights", () => {
  const big = { client: 900, scroll: 3000 };
  const small = { client: 300, scroll: 5200 };
  for (const part of [0, 0.25, 0.5, 1]) {
    const y = readingHeight(
      part * (big.scroll - big.client),
      big.client,
      big.scroll,
    );
    const top = scrollTopFor(
      (y / big.scroll) * small.scroll,
      "scroll",
      0,
      small.client,
      small.scroll,
    );
    assert.ok(Math.abs(top - part * (small.scroll - small.client)) < 1);
  }
  // A note that fits needs no scrolling.
  assert.equal(scrollTopFor(200, "scroll", 0, 900, 500), 0);
  assert.equal(readingHeight(0, 900, 500), 0);
});

test("a caret in view does not move the pane", () => {
  assert.equal(scrollTopFor(500, "caret", 300, 400, 2000), 300);
  assert.equal(scrollTopFor(1500, "caret", 300, 400, 2000), 1220);
  assert.equal(scrollTopFor(10, "caret", 300, 400, 2000), 0);
});

test("landmarks map source to preview and back", () => {
  const marks = [
    { offset: 0, y: 0 },
    { offset: 10, y: 100 },
    { offset: 20, y: 400 },
  ];
  assert.equal(interpolate(marks, "offset", 15), 250);
  assert.equal(interpolate(marks, "y", 250), 15);
  assert.equal(interpolate(marks, "offset", 99), 400);
  assert.equal(interpolate([], "offset", 5), 0);
});
