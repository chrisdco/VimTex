import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { editorDocText, prepareApp, waitConnected } from "./helpers";

/** Stands between the page and the room server so it can be "stopped". */
async function roomServer(page: Page) {
  let up = true;
  const open = new Set<WebSocketRoute>();
  await page.routeWebSocket(/^wss?:\/\/[^/]+\/[\w-]{4,64}(\?|$)/, (ws) => {
    if (!up) return void ws.close();
    open.add(ws);
    ws.connectToServer();
  });
  // The answer Cloudflare gives over the free limit: a page, not JSON.
  await page.route("**/api/rooms/**", (route) =>
    up
      ? route.fallback()
      : route.fulfill({ status: 429, contentType: "text/html", body: "<h1>Error 1027</h1>" }),
  );
  return {
    async stop() {
      up = false;
      for (const ws of open) await ws.close();
      open.clear();
    },
    start() {
      up = true;
    },
  };
}

const banner = (page: Page) => page.locator(".vt-reconnect-banner");

test.describe("When the room server is away", () => {
  test("text typed meanwhile survives a reload and goes back into the room", async ({ page }) => {
    const server = await roomServer(page);
    await prepareApp(page, { displayName: "Ann" });
    await page.goto("/");
    await waitConnected(page);

    await server.stop();
    await expect(banner(page)).toContainText("kept in this browser");
    await page.locator(".cm-content").click();
    await page.keyboard.press("Escape");
    await page.keyboard.type("ggOwritten while away");
    await expect
      .poll(() => page.evaluate(() => Object.keys(localStorage).join()))
      .toContain("vimtex:unsent:");

    page.on("dialog", (dialog) => void dialog.accept());
    await page.reload();
    await expect(page.getByRole("heading", { name: /can't be opened right now/i })).toBeVisible();
    await expect(page.getByLabel(/kept in this browser/i)).toHaveValue(/written while away/);

    server.start();
    await waitConnected(page, 30_000);
    await expect.poll(() => editorDocText(page)).toContain("written while away");
  });

  test("a first visit says so, then opens a working room by itself", async ({ page }) => {
    const server = await roomServer(page);
    await server.stop();
    await prepareApp(page, { displayName: "Ann" });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /new room can't be made/i })).toBeVisible();
    // No address for a room that was never made.
    expect(new URL(page.url()).search).toBe("");

    server.start();
    await waitConnected(page, 30_000);
    expect(page.url()).toMatch(/\?room=\w+#edit=/);
  });

  test("a live connection that never opens is reported", async ({ page }) => {
    await page.routeWebSocket(/^wss?:\/\/[^/]+\/[\w-]{4,64}(\?|$)/, (ws) => void ws.close());
    await prepareApp(page, { displayName: "Ann" });
    await page.goto("/");
    await expect(banner(page)).toContainText("kept in this browser", { timeout: 20_000 });
  });
});

test("switching notes right after typing leaves no unsent copy behind", async ({ page }) => {
  await prepareApp(page, { variant: "forge", editorMode: "standard" });
  await page.goto("/");
  await waitConnected(page);
  await page.locator(".cm-content").click();
  await page.keyboard.type("sent as normal");
  const first = page.url();
  await page.getByRole("button", { name: /new (tab|sheet)/i }).first().click();
  await expect.poll(() => page.url()).not.toBe(first);
  await waitConnected(page);
  expect(await page.evaluate(() => Object.keys(localStorage).join())).not.toContain(
    "vimtex:unsent:",
  );
});
