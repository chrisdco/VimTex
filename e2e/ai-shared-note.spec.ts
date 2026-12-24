import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  editorDocText,
  joinStudioRoom,
  openStudioChat,
  waitConnected,
} from "./helpers";

/** Holds the answer back until the test sends it, or cuts the line. */
async function holdAnswer(page: Page) {
  let answer!: (body: string | null) => void;
  const body = new Promise<string | null>((resolve) => {
    answer = resolve;
  });
  await page.route("**/api/chat", async (route) => {
    const text = await body;
    await (text === null
      ? route.abort("connectionreset")
      : route.fulfill({ contentType: "text/plain; charset=utf-8", body: text })
    ).catch(() => {}); // The page may have stopped waiting.
  });
  return answer;
}

const patch = (...pairs: [string, string][]) =>
  `Done.\n\n@@@PATCH\n${pairs
    .map(([find, then]) => `@@@FIND\n${find}\n@@@THEN\n${then}\n`)
    .join("")}@@@END`;

const NOTE = "first line\nx = 1\nmiddle\nthe cat sat\nlast line";

/** Put NOTE in place of the starter text. */
async function writeNote(page: Page) {
  await onLine(page, 1, "dGi", NOTE);
}

async function twoPeople(browser: Browser, page: Page, experience: "enhanced" | "basic" = "enhanced") {
  const room = await joinStudioRoom(page, { name: "Ana", studioExperience: experience });
  await waitConnected(page);
  await writeNote(page);
  const context = await browser.newContext({ colorScheme: "dark" });
  const ben = await context.newPage();
  await joinStudioRoom(ben, { room, name: "Ben" });
  await waitConnected(ben);
  await expect.poll(() => editorDocText(ben)).toContain("last line");
  return { ben, close: () => context.close() };
}

async function ask(page: Page) {
  const chat = page.getByRole("complementary", { name: /room chat/i });
  await openStudioChat(page);
  await chat.getByPlaceholder(/message/i).fill("@vimothy please");
  await chat.getByRole("button", { name: /send message/i }).click();
  return chat;
}

/** Vim: go to a line and run keys there. */
async function onLine(page: Page, line: number, keys: string, text = "") {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Escape");
  await page.keyboard.type(`${line}G${keys}`);
  if (text) await page.keyboard.insertText(text);
  await page.keyboard.press("Escape");
}

const lines = (page: Page) =>
  page.locator(".cm-line").evaluateAll((all) =>
    all.map((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy
        .querySelectorAll(".cm-ySelectionInfo, .cm-ySelectionCaret, .cm-ySelectionCaretDot, .cm-widgetBuffer")
        .forEach((node) => node.remove());
      return (copy.textContent ?? "").replace(/[\u200b-\u200f\u2060\ufeff]/g, "");
    }),
  );

test.describe("an AI edit in a note someone else is typing in", () => {
  test.skip(({ isMobile }) => isMobile, "Desktop layout only");

  for (const experience of ["enhanced", "basic"] as const) {
    test(`the review follows the note, says what changed, and Accept and undo stay small (${experience})`, async ({
      page,
      browser,
    }, info) => {
      const { ben, close } = await twoPeople(browser, page, experience);
      const answer = await holdAnswer(page);
      const chat = await ask(page);

      // Ben adds a line on top while the AI is still answering.
      await onLine(ben, 1, "O", "ben on top");
      await expect.poll(() => lines(page)).toContain("ben on top");
      answer(patch(["x = 1", "x = 3"], ["the cat sat", "the dog sat"]));
      const accept = chat.getByRole("button", { name: /^accept/i });
      await expect(accept).toHaveText("Accept");
      await expect(page.locator(".cm-ai-diff-line")).toHaveText(["x = 1", "the cat sat"]);

      // Then he changes one of the lines under review.
      await onLine(ben, 5, "0wcw", "bird");
      await expect(chat.getByText(/Someone changed this|This was changed/)).toBeVisible();
      await expect(chat.getByRole("code").filter({ hasText: "the bird sat" })).toBeVisible();
      await expect(accept).toHaveText("Accept 1 of 2");
      await expect(page.locator(".cm-ai-diff-line")).toHaveText(["x = 1"]);
      await page.screenshot({ path: info.outputPath("changed.png") });

      // Ben's caret waits on the last line.
      await onLine(ben, 6, "0");
      await page.waitForTimeout(500);
      await accept.click();
      const applied = ["ben on top", "first line", "x = 3", "middle", "the bird sat", "last line"];
      await expect.poll(() => lines(ben)).toEqual(applied);
      await ben.keyboard.type("iben: ");
      await ben.keyboard.press("Escape");
      applied[5] = "ben: last line";
      await expect.poll(() => lines(page)).toEqual(applied);

      // Undo takes back the AI's edit only.
      await page.locator(".cm-content").click();
      await page.keyboard.press("Escape");
      await page.keyboard.press("u");
      applied[2] = "x = 1";
      await expect.poll(() => lines(ben)).toEqual(applied);
      await close();
    });
  }

  test("when nothing fits any more, it says why and can ask again", async ({ page, browser }, info) => {
    const { ben, close } = await twoPeople(browser, page);
    const answer = await holdAnswer(page);
    const chat = await ask(page);
    answer(patch(["the cat sat", "the dog sat"]));
    await expect(chat.getByRole("button", { name: "Accept" })).toBeVisible();
    await onLine(ben, 4, "dd");
    await expect(chat.getByText("Someone removed this text, so there is nothing to change.")).toBeVisible();
    await expect(chat.getByRole("button", { name: /^accept/i })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("gone.png") });

    await page.unroute("**/api/chat");
    let sent = "";
    await page.route("**/api/chat", (route) => {
      sent = route.request().postDataJSON().document;
      return route.fulfill({
        contentType: "text/plain; charset=utf-8",
        body: patch(["middle", "centre"]),
      });
    });
    await chat.getByRole("button", { name: "Ask again" }).click();
    await chat.getByRole("button", { name: "Accept" }).click();
    expect(sent).toBe("first line\nx = 1\nmiddle\nlast line");
    await expect.poll(() => lines(ben)).toEqual(["first line", "x = 1", "centre", "last line"]);
    await close();
  });

  test("choosing changes, and a double click, apply each once", async ({ page }, info) => {
    await joinStudioRoom(page);
    await writeNote(page);
    const answer = await holdAnswer(page);
    const chat = await ask(page);
    answer(patch(["x = 1", "x = 3"], ["the cat sat", "the dog sat"]));
    await chat.getByText("Choose changes").click();
    await chat.getByRole("checkbox", { name: /x = 3/ }).uncheck();
    await page.screenshot({ path: info.outputPath("choose.png") });
    await chat.getByRole("button", { name: "Accept 1 of 2" }).dblclick();
    await expect.poll(() => lines(page)).toEqual(NOTE.replace("cat", "dog").split("\n"));
  });

  test("Stop and a lost connection leave the note alone", async ({ page }) => {
    await joinStudioRoom(page);
    await writeNote(page);

    let answer = await holdAnswer(page);
    const chat = await ask(page);
    await chat.getByRole("button", { name: /stop|cancel/i }).first().click();
    answer(patch(["x = 1", "x = 3"]));
    await page.waitForTimeout(500);
    await expect(chat.getByRole("button", { name: /^accept/i })).toHaveCount(0);

    await page.unroute("**/api/chat");
    answer = await holdAnswer(page);
    await chat.getByPlaceholder(/message/i).fill("@vimothy again");
    await chat.getByRole("button", { name: /send message/i }).click();
    answer(null);
    await expect(chat.getByRole("button", { name: /retry/i }).first()).toBeVisible();
    await expect(chat.getByRole("button", { name: /^accept/i })).toHaveCount(0);
    expect(await lines(page)).toEqual(NOTE.split("\n"));
  });

  test("an answer that arrives after you moved to another room stays out of it", async ({ page }) => {
    await joinStudioRoom(page);
    await writeNote(page);
    const answer = await holdAnswer(page);
    await ask(page);
    const first = page.url();
    await page.getByRole("button", { name: "Room menu" }).click();
    await page.getByRole("menuitem", { name: /new sheet/i }).click();
    await expect.poll(() => page.url()).not.toBe(first);
    await waitConnected(page);
    await writeNote(page);
    answer(patch(["x = 1", "x = 3"]));
    await page.waitForTimeout(1_000);
    const chat = page.getByRole("complementary", { name: /room chat/i });
    if (!(await chat.isVisible())) await openStudioChat(page);
    await expect(chat.getByRole("button", { name: /^accept/i })).toHaveCount(0);
    await expect(page.locator(".cm-ai-diff-line")).toHaveCount(0);
    expect(await lines(page)).toEqual(NOTE.split("\n"));
  });

  test("without a review, Undo takes back the AI's edit and keeps newer typing", async ({ page }) => {
    await joinStudioRoom(page);
    await writeNote(page);
    await page.evaluate(() => localStorage.setItem("vimtex:aiApplyMode", "auto"));
    await page.reload();
    await expect.poll(() => lines(page)).toEqual(NOTE.split("\n"));
    const answer = await holdAnswer(page);
    await ask(page);
    answer(patch(["x = 1", "x = 3"]));
    await expect(page.getByText("AI edit applied")).toBeVisible();
    await onLine(page, 1, "O", "typed after");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.getByText("AI edit undone")).toBeVisible();
    expect(await lines(page)).toEqual(["typed after", ...NOTE.split("\n")]);
  });

  test("a slow checkpoint does not delay the edit or let it in twice", async ({ page }) => {
    await joinStudioRoom(page);
    await writeNote(page);
    await page.evaluate(() => localStorage.setItem("vimtex:aiSnapshotOnAccept", "1"));
    await page.reload();
    await expect.poll(() => lines(page)).toEqual(NOTE.split("\n"));
    const saved: string[] = [];
    await page.route(/snapshots/, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      saved.push(route.request().postData() ?? "");
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    });
    const answer = await holdAnswer(page);
    const chat = await ask(page);
    answer(patch(["x = 1", "x = 3"]));
    await chat.getByRole("button", { name: "Accept" }).dblclick();
    await expect.poll(() => lines(page), { timeout: 1_000 }).toEqual(NOTE.replace("x = 1", "x = 3").split("\n"));
    await expect(page.getByText(/Checkpoint saved/)).toBeVisible();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toContain("x = 1");
    expect(await lines(page)).toEqual(NOTE.replace("x = 1", "x = 3").split("\n"));
  });
});
