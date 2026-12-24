import assert from "node:assert/strict";
import test from "node:test";
import { generateText } from "ai";
import { createModel } from "./ai-backend.ts";
import { AI_KEYS, AI_PROVIDERS, backendForModel, isServerKeyedModel } from "./ai-providers.ts";

const HOSTS = {
  openrouter: "openrouter.ai",
  opencode: "opencode.ai",
  gemini: "generativelanguage.googleapis.com",
  groq: "api.groq.com",
};

async function sentFor(model) {
  const real = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = {
      host: new URL(String(url)).host,
      auth: new Headers(init.headers).get("authorization"),
      model: JSON.parse(init.body).model,
    };
    return Response.json({
      id: "1", object: "chat.completion", created: 1, model: "m",
      choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
  };
  try {
    const app = { appName: "VimTex", appUrl: "https://vimtex.local" };
    await generateText({ model: createModel(model, "my-key", app), prompt: "hi", maxRetries: 0 });
  } finally {
    globalThis.fetch = real;
  }
  return sent;
}

test("every key goes only to its own service", async () => {
  for (const { backend, testModel } of AI_KEYS) {
    assert.equal(backendForModel(testModel), backend);
    const sent = await sentFor(testModel);
    assert.equal(sent.host, HOSTS[backend]);
    assert.equal(sent.auth, "Bearer my-key");
  }
});

test("the service gets its own model id, and look-alikes stay apart", async () => {
  assert.equal((await sentFor("groq:openai/gpt-oss-20b")).model, "openai/gpt-oss-20b");
  assert.equal((await sentFor("gemini:gemini-flash-latest")).model, "gemini-flash-latest");
  assert.equal(backendForModel("openai/gpt-oss-20b"), "openrouter");
});

test("Gemini and Groq never use a shared key", () => {
  for (const { backend, models } of AI_PROVIDERS)
    if (backend === "gemini" || backend === "groq")
      for (const { id } of models) assert.equal(isServerKeyedModel(id), false);
  assert.equal(isServerKeyedModel("groq:anything"), false);
});
