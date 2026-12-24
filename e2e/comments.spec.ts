import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  editorDocText,
  joinStudioRoom,
  openForge,
  prepareApp,
  replaceDocWithMarker,
  waitConnected,
} from "./helpers";

/** The marked text, without the carets of others that may stand in it. */
const marked = (page: Page) =>
  page.locator(".cm-content").evaluate((el) =>
    [...el.querySelectorAll(".cm-comment")]
      .map((mark) => {
        const copy = mark.cloneNode(true) as HTMLElement;
        copy.querySelectorAll("[class*=cm-ySelection]").forEach((n) => n.remove());
        return copy.textContent!.replace(/[\u2060\u200b\ufeff]/g, "");
      })
      .join(""),
  );
const expectMarked = (page: Page, text: string) =>
  expect.poll(() => marked(page)).toBe(text);
const panel = (page: Page) => page.getByRole("complementary", { name: "Comments" });
const thread = (page: Page) => panel(page).getByRole("listitem").first();

async function write(page: Page, text: string) {
  await replaceDocWithMarker(page, text);
  await page.keyboard.press("0");
}

/** Vim: select the word under the caret and comment on it. */
async function commentOnWord(page: Page, text: string) {
  await page.keyboard.type("viwgc");
  const box = panel(page).getByRole("textbox", { name: "Your comment" });
  await expect(box).toBeFocused();
  await box.fill(text);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(box).toHaveCount(0);
}

async function openPanel(page: Page) {
  await page.getByRole("button", { name: "Comments", exact: true }).click();
  await expect(panel(page)).toBeVisible();
}

async function two(browser: Browser, isMobile: boolean) {
  const room = `comments-${Date.now().toString(16)}`;
  const viewport = isMobile ? { width: 390, height: 780 } : { width: 1280, height: 800 };
  const contexts = [
    await browser.newContext({ viewport }),
    await browser.newContext({ viewport }),
  ];
  const [ada, bob] = [await contexts[0]!.newPage(), await contexts[1]!.newPage()];
  await joinStudioRoom(ada!, { room, name: "Ada" });
  await joinStudioRoom(bob!, { room, name: "Bob" });
  await waitConnected(ada!);
  await waitConnected(bob!);
  const close = () => Promise.all(contexts.map((c) => c.close()));
  return { ada: ada!, bob: bob!, close };
}

test.describe("Comments (#181)", () => {
  test.setTimeout(90_000);

  test("comment, reply, edit around it, delete and undo, resolve", async ({
    browser,
    isMobile,
  }) => {
    const { ada, bob, close } = await two(browser, isMobile);
    try {
      // Nothing about comments shows until there is one.
      await expect(ada.getByRole("button", { name: "Comments", exact: true })).toHaveCount(0);
      await write(ada, "banana split");
      await commentOnWord(ada, "Is $x^2$ meant, @Bob? 50% sure <b>no</b>");
      await expectMarked(ada, "banana");
      await expect(ada.locator(".cm-content")).toBeFocused();
      const said = thread(ada).locator(".vt-comment__text");
      await expect(said.locator(".katex")).toBeVisible();
      await expect(said.locator("strong")).toHaveText("@Bob");
      await expect(said).toContainText("50% sure <b>no</b>");

      // Bob reads it and answers.
      await expectMarked(bob, "banana");
      await openPanel(bob);
      await expect(thread(bob)).toContainText("Ada");
      await expect(thread(bob).getByRole("button", { name: "Edit" })).toHaveCount(0);
      await thread(bob).getByRole("button", { name: "Reply" }).click();
      await bob.keyboard.type("Yes it is");
      await bob.keyboard.press("ControlOrMeta+Enter");
      await expect(thread(ada)).toContainText("Yes it is");
      await expect(
        panel(ada).getByRole("status").filter({ hasText: "Bob replied: Yes it is" }),
      ).toBeAttached();

      // Bob types before and inside the text.
      await thread(bob).getByRole("button", { name: "Go to line 1" }).click();
      if (isMobile) await bob.locator(".cm-content").focus();
      await bob.keyboard.type("iripe ");
      await bob.keyboard.press("Escape");
      await expectMarked(ada, "banana");
      await expect.poll(() => editorDocText(ada)).toBe("ripe banana split");

      // Its text goes: the thread stays. Undo brings both back, for both.
      await ada.locator(".cm-content").focus();
      await ada.keyboard.type("dd");
      await expect(thread(ada)).toContainText("no longer in the note");
      await expect(thread(bob)).toContainText("no longer in the note");
      await expect(ada.locator(".cm-comment")).toHaveCount(0);
      await ada.keyboard.type("u");
      await expectMarked(ada, "banana");
      await expectMarked(bob, "banana");
      await expect(thread(bob).getByRole("button", { name: "Go to line 1" })).toBeVisible();

      // Resolving puts it away, and it can come back.
      await thread(bob).getByRole("button", { name: "Resolve" }).click();
      await expect(bob.locator(".cm-comment")).toHaveCount(0);
      await expect(panel(bob)).toContainText("Every comment is resolved.");
      await panel(bob).getByRole("button", { name: "Resolved (1)" }).click();
      await expect(thread(bob)).toContainText("Resolved by Bob");
      // Ada was on it, so it does not vanish under her.
      await expect(thread(ada)).toContainText("Resolved by Bob");
      await thread(ada).getByRole("button", { name: "Reopen" }).click();
      await expectMarked(bob, "banana");

      // Deleting asks first, in place.
      await thread(bob).getByRole("button", { name: "Delete" }).click();
      await thread(bob).getByRole("button", { name: "Delete" }).last().click();
      await expect(thread(ada)).not.toContainText("Yes it is");
    } finally {
      await close();
    }
  });

  test("]c and [c move between comments, and a reload keeps them", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "keyboard only");
    await joinStudioRoom(page, { name: "Ada" });
    await waitConnected(page);
    await write(page, "alpha beta gamma");
    await commentOnWord(page, "First");
    await page.keyboard.type("$");
    await commentOnWord(page, "Last");
    await page.keyboard.type("0w]c");
    await expect(page.locator(".cm-comment--active")).toHaveText("gamma");
    await page.keyboard.type("[c");
    await expect(page.locator(".cm-comment--active")).toHaveText("alpha");
    await expect(page.getByRole("status").filter({ hasText: "Line 1, Ada: First" })).toBeAttached();
    await page.keyboard.press("ControlOrMeta+Alt+n");
    await expect(page.locator(".cm-comment--active")).toHaveText("gamma");

    await panel(page).getByRole("button", { name: /copy open comments/i }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/^Line 1\n> alpha\nAda \(.*\): First\n\nLine 1\n> gamma\n/);

    // The server saves a moment after the last change.
    await page.waitForTimeout(2_500);
    await page.reload();
    await expect(page.locator(".cm-comment")).toHaveCount(2);
    await openPanel(page);
    // Still this person's own comment after a reload.
    await expect(thread(page).getByRole("button", { name: "Edit" })).toBeVisible();
  });

  test("the selection bar and the palette comment too, and the preview shows where", async ({
    page,
  }) => {
    await joinStudioRoom(page, { name: "Ada" });
    await waitConnected(page);
    await write(page, "\\[ x = 2 \\]");
    if ((await page.locator(".latex-preview").count()) === 0) {
      await page.keyboard.press("ControlOrMeta+Shift+V");
    }
    await page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "Comment" }).click();
    const box = panel(page).getByRole("textbox", { name: "Your comment" });
    await expect(box).toBeFocused();
    await box.fill("Which root?");
    await panel(page).getByRole("button", { name: "Comment", exact: true }).click();
    await panel(page).getByRole("button", { name: "Close comments" }).click();
    await expect(panel(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Open the comment on this equation" }).click();
    await expect(thread(page)).toContainText("Which root?");
    await expect(thread(page)).toHaveAttribute("aria-current", "true");
    await panel(page).getByRole("button", { name: "Close comments" }).click();
    await page.locator(".cm-comment-marker").click();
    await expect(panel(page)).toBeVisible();

    await page.locator(".cm-content").focus();
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: /command/i });
    await palette.getByRole("combobox").fill("comment on the selection");
    await page.keyboard.press("Enter");
    await expect(box).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
  });

  test("view-only people can read comments, and are told why they can't write", async ({
    browser,
  }) => {
    const owner = await (await browser.newContext()).newPage();
    const guest = await (await browser.newContext()).newPage();
    try {
      await prepareApp(owner, { displayName: "Ada" });
      await prepareApp(guest, { displayName: "Guest" });
      await owner.goto("/");
      await waitConnected(owner);
      await write(owner, "banana split");
      await commentOnWord(owner, "Hello reader");
      await owner.getByRole("button", { name: /share room/i }).click();
      await owner.getByRole("button", { name: /copy view-only link/i }).click();
      const link = () => owner.evaluate(() => navigator.clipboard.readText());
      await expect.poll(link).toContain("#view=");
      await guest.goto(await link());
      await expectMarked(guest, "banana");
      await openPanel(guest);
      await expect(panel(guest)).toContainText("You have a view-only link.");
      await expect(thread(guest)).toContainText("Hello reader");
      await expect(thread(guest).getByRole("button")).toHaveText(["Go to line 1"]);
      await guest.keyboard.press("ControlOrMeta+Alt+m");
      await expect(guest.getByText(/view-only link, so you can read comments/)).toBeVisible();
      await expect(panel(guest).getByRole("textbox")).toHaveCount(0);
    } finally {
      await owner.context().close();
      await guest.context().close();
    }
  });

  test("Forge has the same panel", async ({ page }) => {
    await openForge(page, { displayName: "Ada" });
    await waitConnected(page);
    await write(page, "banana split");
    await page.keyboard.type("viw");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await panel(page).getByRole("textbox", { name: "Your comment" }).fill("Here too");
    await panel(page).getByRole("button", { name: "Comment", exact: true }).click();
    await expectMarked(page, "banana");
    await expect(thread(page)).toContainText("Here too");
    // The rail, or on phones the tabs at the bottom.
    await expect(
      page
        .getByRole("navigation", { name: "Right panels" })
        .getByRole("button", { name: "Comments" }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});
