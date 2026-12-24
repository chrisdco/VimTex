import assert from "node:assert/strict";
import test from "node:test";
import {
  SETTLE_MS,
  doneWriting,
  noteWritten,
  writingSpotIn,
} from "./writing-spot.ts";

const same = (pos) => pos;

test("an equation is unfinished until the caret leaves it", () => {
  noteWritten(12, true, same);
  assert.equal(writingSpotIn(10, 20), 12);
  assert.equal(writingSpotIn(13, 20), null);
  doneWriting();
  assert.equal(writingSpotIn(10, 20), null);
});

test("a pause settles a closed equation, not one still open", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  noteWritten(12, true, same);
  t.mock.timers.tick(SETTLE_MS);
  assert.equal(writingSpotIn(10, 20), null);
  assert.equal(writingSpotIn(10, 20, true), 12);
  doneWriting();
});

test("someone else typing above moves your spot, and theirs counts too", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  noteWritten(50, true, same);
  noteWritten(5, false, (pos) => pos + 1);
  assert.equal(writingSpotIn(51, 51), 51);
  assert.equal(writingSpotIn(0, 9), 5);
  t.mock.timers.tick(SETTLE_MS);
  assert.equal(writingSpotIn(0, 9, true), null);
  doneWriting();
});
