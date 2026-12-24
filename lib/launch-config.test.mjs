import assert from "node:assert/strict";
import test from "node:test";
import { checkDeployEnv, collabWsUrl, roomServiceOrigin, siteUrl } from "./launch-config.ts";
import { originAllowed } from "../workers/collab/src/cors.ts";

const WORKER = "https://vimtex-collab.me.workers.dev";

test("a pasted Worker address is tidied, and gives the live address too", () => {
  for (const pasted of [WORKER, `${WORKER}/`, ` ${WORKER}/healthz\n`, `"${WORKER}"`, "vimtex-collab.me.workers.dev"]) {
    assert.equal(roomServiceOrigin({ ROOM_SERVICE_ORIGIN: pasted }), WORKER, pasted);
    assert.equal(collabWsUrl({ ROOM_SERVICE_ORIGIN: pasted }), "wss://vimtex-collab.me.workers.dev", pasted);
  }
  assert.equal(collabWsUrl({ ROOM_SERVICE_ORIGIN: "http://127.0.0.1:8787" }), "ws://127.0.0.1:8787");
  assert.equal(collabWsUrl({ NEXT_PUBLIC_COLLAB_WS_URL: `${WORKER}/` }), "wss://vimtex-collab.me.workers.dev");
  assert.equal(collabWsUrl({}), null);
  assert.equal(roomServiceOrigin({ ROOM_SERVICE_ORIGIN: "  " }), null);
});

test("a public build stops when rooms could not work", () => {
  const vercel = { VERCEL: "1", VERCEL_ENV: "production" };
  assert.match(checkDeployEnv(vercel), /ROOM_SERVICE_ORIGIN is missing/);
  assert.match(checkDeployEnv({ ...vercel, ROOM_SERVICE_ORIGIN: "http://127.0.0.1:8787" }), /not a public https/);
  assert.match(checkDeployEnv({ ...vercel, ROOM_SERVICE_ORIGIN: "https://vimtex-collab.<account>.workers.dev" }), /not a public https/);
  assert.match(
    checkDeployEnv({ ...vercel, ROOM_SERVICE_ORIGIN: WORKER, NEXT_PUBLIC_COLLAB_WS_URL: "wss://other.workers.dev" }),
    /different servers/,
  );
  assert.equal(checkDeployEnv({ ...vercel, ROOM_SERVICE_ORIGIN: WORKER }), null);
  assert.equal(checkDeployEnv({ VERCEL: "1", VERCEL_ENV: "preview" }), null);
  assert.equal(checkDeployEnv({}), null);
});

test("share pictures use the public address, not the one behind a login", () => {
  const env = {
    VERCEL_ENV: "production",
    VERCEL_URL: "app-abc123.vercel.app",
    VERCEL_PROJECT_PRODUCTION_URL: "app.vercel.app",
  };
  assert.equal(siteUrl(env), "https://app.vercel.app");
  assert.equal(siteUrl({ ...env, VERCEL_ENV: "preview" }), "https://app-abc123.vercel.app");
  assert.equal(siteUrl({ ...env, NEXT_PUBLIC_APP_URL: "https://vimtex.example/" }), "https://vimtex.example");
});

test("ALLOWED_ORIGINS works as pasted from the address bar", () => {
  for (const pasted of ["https://app.vercel.app", "https://app.vercel.app/", " https://App.vercel.app/welcome ", "app.vercel.app"]) {
    const env = { ALLOWED_ORIGINS: `https://first.example, ${pasted}` };
    assert.equal(originAllowed("https://app.vercel.app", env), true, pasted);
    assert.equal(originAllowed("https://evil.example", env), false);
    assert.equal(originAllowed("http://app.vercel.app", env), false);
  }
});
