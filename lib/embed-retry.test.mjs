import assert from "node:assert/strict";
import test from "node:test";
import { embedRetryDelay } from "./embed-retry.ts";

const middle = () => 0.5;

test("waits grow with each failure and stop at a limit", () => {
  assert.deepEqual(
    [1, 2, 3, 50].map((n) => embedRetryDelay(n, false, middle)),
    [1_000, 2_000, 4_000, 30_000],
  );
  assert.deepEqual(
    [1, 2, 3, 50].map((n) => embedRetryDelay(n, true, middle)),
    [15_000, 30_000, 60_000, 120_000],
  );
});

test("readers who fail together are spread out", () => {
  assert.equal(embedRetryDelay(1, true, () => 0), 11_250);
  assert.equal(embedRetryDelay(1, true, () => 1), 18_750);
});
