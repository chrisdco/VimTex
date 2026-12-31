import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_KEYS,
  DEFAULT_AI_MODEL,
  backendForModel,
  isRetiredModel,
  isServerKeyedModel,
  isValidModelId,
  providerForModel,
} from "./ai-providers.ts";

test("default model is a free one from OpenRouter", () => {
  assert.equal(DEFAULT_AI_MODEL, "google/gemma-4-31b-it:free");
  assert.equal(isValidModelId(DEFAULT_AI_MODEL), true);
  assert.equal(backendForModel(DEFAULT_AI_MODEL), "openrouter");
  assert.equal(isServerKeyedModel(DEFAULT_AI_MODEL), true);
});

test("a key is tested with a model we still list", () => {
  for (const { backend, testModel } of AI_KEYS) {
    assert.equal(isValidModelId(testModel), true, testModel);
    assert.equal(backendForModel(testModel), backend);
  }
});

test("only free models we dropped count as retired", () => {
  assert.equal(isRetiredModel("deepseek-v4-flash-free"), true);
  assert.equal(isRetiredModel("openai/gpt-oss-20b:free"), true);
  assert.equal(isRetiredModel(DEFAULT_AI_MODEL), false);
  assert.equal(isRetiredModel("someone/their-own-model"), false);
});

test("removed hy3 is no longer valid", () => {
  assert.equal(isValidModelId("tencent/hy3:free"), false);
});

test("OpenCode free models use opencode backend", () => {
  assert.equal(backendForModel("deepseek-v4.1-flash-free"), "opencode");
  assert.equal(providerForModel("deepseek-v4.1-flash-free").id, "opencode");
  assert.equal(isServerKeyedModel("deepseek-v4.1-flash-free"), true);
});

test("BYOK models require user key source", () => {
  assert.equal(providerForModel("openai/gpt-4o-mini").keySource, "user");
  assert.equal(isServerKeyedModel("openai/gpt-4o-mini"), false);
});
