import { defineConfig, devices } from "@playwright/test";

const SITE = "http://127.0.0.1:3001";
const ROOMS = "http://127.0.0.1:8787";

/** Browser tests against the Worker. Build the site with ROOM_SERVICE_ORIGIN set to ROOMS first. */
export default defineConfig({
  testDir: "./e2e-worker",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: SITE, colorScheme: "dark" },
  webServer: [
    {
      command: `npx wrangler dev -c workers/collab/wrangler.jsonc --env production --port 8787 --persist-to .wrangler/e2e --var ROOM_SECRET:browser-tests --var ALLOWED_ORIGINS:${SITE}`,
      url: `${ROOMS}/healthz`,
      timeout: 60_000,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
    { command: "npx next start -H 127.0.0.1 -p 3001", url: SITE, timeout: 60_000 },
  ],
});
