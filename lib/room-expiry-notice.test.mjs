import assert from "node:assert/strict";
import test from "node:test";
import { expiryNoticeKey, expiryStage } from "./room-expiry-notice.ts";

const HOUR = 3_600_000;

test("speaks up within 3 days, and again in the last hour", () => {
  const at = (left) => expiryStage(1_000 + left, 1_000);
  assert.equal(expiryStage(null, 0), null);
  assert.equal(expiryStage(undefined, 0), null);
  assert.equal(at(72 * HOUR + 1), null);
  assert.equal(at(72 * HOUR), "soon");
  assert.equal(at(HOUR + 1), "soon");
  assert.equal(at(HOUR), "last");
  assert.equal(at(0), null);
});

test("hiding it does not carry over to a new expiry or the last hour", () => {
  const key = expiryNoticeKey("aaaa", 5, "soon");
  assert.notEqual(key, expiryNoticeKey("aaaa", 6, "soon"));
  assert.notEqual(key, expiryNoticeKey("aaaa", 5, "last"));
});
