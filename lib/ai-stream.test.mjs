import assert from "node:assert/strict";
import test from "node:test";
import { createModel } from "./ai-backend.ts";
import { isUsableAiKey } from "./ai-providers.ts";
import { aiReplyStream } from "./ai-stream.ts";
import { readAiErrorTrailer, stripAiUsageTrailer } from "./ai-usage.ts";

/** What the browser is sent, and what the server logs, for this answer. */
async function reply(answer) {
  const real = { fetch: globalThis.fetch, error: console.error };
  const logged = [];
  globalThis.fetch = async () => answer();
  console.error = (...args) => logged.push(args.map(String).join(" "));
  try {
    const model = createModel("groq:openai/gpt-oss-20b", "my-key", { appName: "a", appUrl: "https://a.local" });
    const stream = aiReplyStream(
      { model, prompt: "the note", maxRetries: 0 },
      { model: "m", modelLabel: "GPT-OSS 20B" },
    );
    return { text: await new Response(stream).text(), logged };
  } finally {
    globalThis.fetch = real.fetch;
    console.error = real.error;
  }
}
const word = (content) =>
  `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`;
const events = (body) => () => new Response(body, { headers: { "content-type": "text/event-stream" } });

test("a refused key says so, rather than arriving as an empty reply", async () => {
  const { text, logged } = await reply(() =>
    Response.json({ error: { message: "Invalid API Key", type: "x" } }, { status: 401 }));
  assert.match(readAiErrorTrailer(text), /key rejected/i);
  assert.doesNotMatch(logged.join(), /the note|my-key|Invalid API Key/);
});

test("too many requests, and a reply that breaks off, say why too", async () => {
  const busy = await reply(() => Response.json({ error: { message: "Slow down" } }, { status: 429 }));
  assert.match(readAiErrorTrailer(busy.text), /GPT-OSS 20B is rate-limited/);
  const cut = await reply(events(`${word("Half an ans")}data: {"error":{"message":"Overloaded"}}\n\n`));
  assert.match(cut.text, /^Half an ans/);
  assert.ok(readAiErrorTrailer(cut.text));
});

test("a whole reply has no such line", async () => {
  const { text } = await reply(events(`${word("All ")}${word("of it")}data: [DONE]\n\n`));
  assert.equal(readAiErrorTrailer(text), null);
  assert.equal(stripAiUsageTrailer(text).message, "All of it");
  assert.equal(readAiErrorTrailer("The note says @@@VIMTEX_ERROR here"), null);
});

test("a key pasted with a line break is refused before it can reach an error", () => {
  for (const bad of ["", "gsk_a\nb", "gsk a", "gsk_ж", "x".repeat(501)]) assert.equal(isUsableAiKey(bad), false);
  assert.ok(isUsableAiKey("sk-or-v1-0a_Z.9~"));
});
