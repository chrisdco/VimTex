import { expect, test, type Page } from "@playwright/test";
import { insertMode, joinStudioRoom, openStudioChat } from "./helpers";

/** Answer /api/chat with fixed text, so no model is asked. */
async function answerWith(page: Page, reply: string) {
  await page.route("**/api/chat", (route) =>
    route.fulfill({ contentType: "text/plain; charset=utf-8", body: reply }),
  );
}

async function ask(page: Page, text: string) {
  const chat = page.getByRole("complementary", { name: /room chat/i });
  await openStudioChat(page);
  await chat.getByPlaceholder(/message/i).fill(`@vimothy ${text}`);
  await chat.getByRole("button", { name: /send message/i }).click();
  return chat;
}

test.describe("AI edits in the chat", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop layout only");

  test("a rename chain is applied in full on Accept", async ({ page }) => {
    await joinStudioRoom(page);
    const editor = page.locator(".cm-content");
    await insertMode(page);
    await page.keyboard.insertText("first u = 1\nsecond v = 2");
    await answerWith(
      page,
      "Renamed.\n\n@@@PATCH\n@@@FIND\nu =\n@@@THEN\nv =\n@@@FIND\nv =\n@@@THEN\nw =\n@@@END",
    );
    const chat = await ask(page, "rename v to w and u to v");
    await expect(chat.getByText("Renamed.")).toBeVisible();
    await chat.getByRole("button", { name: /accept/i }).first().click();
    await expect(editor).toContainText("first v = 1");
    await expect(editor).toContainText("second w = 2");
  });

  test("says so when part of an edit does not match", async ({ page }) => {
    await joinStudioRoom(page);
    await insertMode(page);
    await page.keyboard.insertText("alpha");
    await answerWith(
      page,
      "Done.\n\n@@@PATCH\n@@@FIND\nalpha\n@@@THEN\nbeta\n@@@FIND\nnot there\n@@@THEN\nx\n@@@END",
    );
    await ask(page, "change it");
    await expect(page.getByText(/1 of 2 changes did not match/)).toBeVisible();
  });
});
