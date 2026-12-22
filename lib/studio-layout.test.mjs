import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultStudioPreviewWidth,
  resolveStudioPreviewWidth,
} from "./studio-layout.ts";

test("the default preview width follows the window", () => {
  assert.equal(defaultStudioPreviewWidth(1440), 605);
  assert.equal(defaultStudioPreviewWidth(3000), 760);
});

test("the old saved default is upgraded, a chosen width is kept", () => {
  assert.equal(resolveStudioPreviewWidth(400, 1440), 605);
  assert.equal(resolveStudioPreviewWidth(420, 1440), 420);
});
