import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

const { admitServerAi } = await import("./ai-admit.ts");
const { AI_PROVIDERS } = await import("./ai-providers.ts");

const KEYS = [
  "NODE_ENV",
  "VERCEL",
  "AI_ADMISSION_BYPASS",
  "AI_ADMISSION_SECRET",
  "AI_ADMISSION_ORIGIN",
  "ROOM_SERVICE_ORIGIN",
];
const serverModel = AI_PROVIDERS.find((p) => p.keySource === "server").models[0].id;
const request = { model: serverModel, turnstileToken: "token", clientIp: "1.2.3.4" };

describe("admitServerAi configuration", () => {
  let saved;
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
    process.env.NODE_ENV = "production";
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("refuses shared AI on Vercel when admission is not configured", async () => {
    process.env.VERCEL = "1";
    const result = await admitServerAi(request);
    assert.equal(result.ok, false);
    assert.equal(result.status, 503);
  });

  it("still allows bring-your-own-key on a misconfigured Vercel deploy", async () => {
    process.env.VERCEL = "1";
    assert.deepEqual(await admitServerAi({ ...request, userApiKey: "sk-user" }), { ok: true });
  });

  it("keeps self-hosted Node working without a Worker", async () => {
    assert.deepEqual(await admitServerAi(request), { ok: true });
  });

  it("honors the explicit bypass on Vercel", async () => {
    process.env.VERCEL = "1";
    process.env.AI_ADMISSION_BYPASS = "1";
    assert.deepEqual(await admitServerAi(request), { ok: true });
  });
});
