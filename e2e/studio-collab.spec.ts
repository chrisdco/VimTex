import { expect, test } from "@playwright/test";
import {
  editorDocText,
  insertMode,
  joinStudioRoom,
  openStudioChat,
  prepareApp,
  replaceDocWithMarker,
  studioChatButton,
  waitConnected,
} from "./helpers";

test.describe("Studio collaboration (#10)", () => {
  test("name picker is required before the editor mounts", async ({ page }) => {
    await joinStudioRoom(page, { name: "Gate" });
    await expect(page.getByText("VimTex").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /share room/i })).toBeVisible();
    await expect(
      page.getByRole("button", { name: studioChatButton }),
    ).toBeVisible();
  });

  test("two clients sync note edits both ways", async ({ browser }) => {
    test.setTimeout(90_000);
    const room = `sync-${Date.now().toString(16)}`;

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await joinStudioRoom(pageA, { room, name: "Alice" });
      await joinStudioRoom(pageB, { room, name: "Bob" });

      await waitConnected(pageA);
      await waitConnected(pageB);

      await expect
        .poll(async () => pageA.getByText(/2 online/i).count(), {
          timeout: 20_000,
        })
        .toBeGreaterThan(0);

      await replaceDocWithMarker(pageA, "alpha-sync-marker");
      await expect
        .poll(async () => editorDocText(pageB), { timeout: 20_000 })
        .toContain("alpha-sync-marker");

      await replaceDocWithMarker(pageB, "beta-sync-marker");
      await expect
        .poll(async () => editorDocText(pageA), { timeout: 20_000 })
        .toContain("beta-sync-marker");
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test("chat message is visible to the peer", async ({ browser }) => {
    test.setTimeout(90_000);
    const room = `chat-${Date.now().toString(16)}`;

    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await joinStudioRoom(pageA, { room, name: "ChatA" });
      await joinStudioRoom(pageB, { room, name: "ChatB" });
      await waitConnected(pageA);
      await waitConnected(pageB);

      await openStudioChat(pageA);
      await openStudioChat(pageB);

      const chatA = pageA.getByRole("complementary", { name: /room chat/i });
      const chatB = pageB.getByRole("complementary", { name: /room chat/i });
      await expect(chatA).toBeVisible();
      await expect(chatB).toBeVisible();

      const marker = `ping-${Date.now().toString(16)}`;
      await chatA.getByPlaceholder(/message/i).fill(marker);
      await chatA.getByRole("button", { name: /send message/i }).click();

      await expect(chatA.getByText(marker)).toBeVisible({ timeout: 10_000 });
      await expect(chatB.getByText(marker)).toBeVisible({ timeout: 20_000 });
      await expect(chatB.getByText("ChatA").first()).toBeVisible();
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test("joining a cleared room leaves it empty", async ({ browser }) => {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    try {
      await prepareApp(pageA, { displayName: "Alice" });
      await prepareApp(pageB, { displayName: "Bob" });
      await pageA.goto("/");
      await waitConnected(pageA);
      await expect(pageA).toHaveURL(/#edit=/);
      await replaceDocWithMarker(pageA, "x");
      await pageA.keyboard.press("x");

      await pageB.goto(pageA.url());
      await waitConnected(pageB);
      await expect(pageA.getByText(/2 online/i).first()).toBeVisible();
      // The starter note would have arrived with B's first sync.
      await insertMode(pageA);
      await pageA.keyboard.type("only this");
      await expect
        .poll(() => editorDocText(pageB), { timeout: 20_000 })
        .toBe("only this");
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test("Vim u takes back one of two quick commands", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "keyboard path");
    await joinStudioRoom(page, { name: "Undo" });
    await waitConnected(page);
    await replaceDocWithMarker(page, "one two three");
    await page.keyboard.press("0");
    await page.keyboard.press("x");
    await page.keyboard.press("x");
    await page.keyboard.press("u");
    await expect.poll(() => editorDocText(page)).toBe("ne two three");
  });
});
