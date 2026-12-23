import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { caseById } from "../cases/index.mjs";
import { pickCases, runLive } from "../lib/live.mjs";

// The real /api/chat handler and AI library run here. Only the network is
// replaced, so no model is asked and nothing is spent.
const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

const MODEL = "openai/gpt-4o-mini";
function fakeProvider(respond) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), auth: new Headers(init.headers).get("authorization"), body: JSON.parse(init.body) });
    return respond(sent.length);
  };
  return sent;
}
const reply = (content) =>
  Response.json({
    id: "test",
    model: MODEL,
    object: "chat.completion",
    created: 1,
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
    usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128 },
  });

describe("live runner, with a stand-in for the network", () => {
  it("sends the app's prompt and saves the raw answer, time and tokens", async () => {
    const sent = fakeProvider(() => reply("I cannot edit in Ask mode. Switch to Edit."));
    const saved = [];
    const { answers } = await runLive({
      cases: [caseById.get("ask-wants-edit")],
      model: MODEL,
      apiKey: "test-key",
      max: 5,
      save: (a) => saved.push(a.length),
    });
    assert.equal(sent.length, 1);
    assert.match(sent[0].url, /openrouter\.ai/);
    assert.equal(sent[0].auth, "Bearer test-key");
    assert.match(JSON.stringify(sent[0].body.messages), /Ask mode: answer questions/);
    assert.equal(answers[0].reply, "I cannot edit in Ask mode. Switch to Edit.");
    assert.equal(answers[0].usage.inputTokens, 120);
    assert.ok(answers[0].latencyMs >= 0);
    assert.deepEqual(saved, [1]);
  });

  it("never sends more requests than the limit", async () => {
    const sent = fakeProvider(() => reply("ok"));
    const cases = pickCases(6);
    const { sent: counted } = await runLive({ cases, model: MODEL, apiKey: "k", max: 3 });
    assert.equal(sent.length, 3);
    assert.equal(counted, 3);
  });

  it("counts the library's own retries, stops at the limit, and hides the key", async () => {
    const sent = fakeProvider(() => Response.json({ error: { message: "busy secret-key", code: 429 } }, { status: 429 }));
    const { answers } = await runLive({ cases: pickCases(3), model: MODEL, apiKey: "secret-key", max: 2 });
    assert.equal(sent.length, 2);
    assert.ok(answers[0].error);
    assert.ok(!JSON.stringify(answers).includes("secret-key"));
  });

  it("puts fetch back afterwards", async () => {
    fakeProvider(() => reply("ok"));
    const before = globalThis.fetch;
    await runLive({ cases: pickCases(1), model: MODEL, apiKey: "k", max: 1 });
    assert.equal(globalThis.fetch, before);
  });
});

describe("choosing cases", () => {
  it("covers as many groups as it can", () => {
    assert.equal(new Set(pickCases(11).map((c) => c.group)).size, 11);
    assert.equal(pickCases(500).length, 50);
  });
});
