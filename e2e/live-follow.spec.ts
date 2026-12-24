import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  editorDocText,
  joinStudioRoom,
  openForge,
  prepareApp,
  waitConnected,
} from "./helpers";

const LONG_NOTE = [
  "# Start",
  ...Array.from(
    { length: 40 },
    (_, i) => `Step ${i + 1} of the working.\n\\[ x_{${i + 1}} = ${i + 1}^2 \\]\n`,
  ),
  "# The end",
].join("\n");

/** Two people, two windows of different sizes, one long note. */
async function twoPeople(browser: Browser, isMobile = false) {
  const room = `live-${Date.now().toString(16)}`;
  const adaContext = await browser.newContext({
    viewport: { width: 1280, height: 860 },
  });
  const bobContext = await browser.newContext({
    viewport: isMobile
      ? { width: 390, height: 780 }
      : { width: 1000, height: 560 },
  });
  const ada = await adaContext.newPage();
  const bob = await bobContext.newPage();
  await joinStudioRoom(ada, { room, name: "Ada" });
  await joinStudioRoom(bob, { room, name: "Bob" });
  await waitConnected(ada);
  await waitConnected(bob);
  await expect(ada.getByText(/2 online/i)).toBeVisible();
  await expect(bob.getByText(/2 online/i)).toBeVisible();
  for (const page of [ada, bob]) await split(page);
  // Vim: empty the note, then paste the long one.
  await ada.locator(".cm-content").click();
  await ada.keyboard.press("Escape");
  await ada.keyboard.type("ggdGi");
  await ada.evaluate((text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    document
      .querySelector(".cm-content")!
      .dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
  }, LONG_NOTE);
  await ada.keyboard.press("Escape");
  await expect
    .poll(() => bob.locator(".latex-preview .vt-tex-src").count())
    .toBe(40);
  await ada.keyboard.type("gg");
  const close = async () => {
    await adaContext.close();
    await bobContext.close();
  };
  return { ada, bob, close };
}

async function split(page: Page) {
  if ((await page.locator(".latex-preview").count()) > 0) return;
  await page.keyboard.press("ControlOrMeta+Shift+V");
  await expect(page.locator(".latex-preview")).toBeVisible();
}

async function followFromList(page: Page, name: string) {
  await page.getByRole("button", { name: /\d online/i }).click();
  await page
    .getByRole("dialog", { name: /people in this room/i })
    .getByRole("button", { name: `Follow ${name}` })
    .click();
}

const bar = (page: Page) => page.locator(".vt-live-bar");

/** Is equation `n` (1-based) inside the preview's visible part? */
function equationInView(page: Page, n: number) {
  return page.evaluate((index) => {
    const pane = document.querySelector(".latex-preview")!;
    const el = pane.querySelectorAll(".vt-tex-src")[index - 1]!;
    const a = pane.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    return b.bottom > a.top && b.top < a.bottom;
  }, n);
}

const scrollTop = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => el.scrollTop);

async function wheelOver(page: Page, selector: string, by: number) {
  await page.locator(selector).hover();
  await page.mouse.wheel(0, by);
}

test.describe("Follow, present and point (#81)", () => {
  test.setTimeout(90_000);

  test("following moves both panes, and acting yourself stops it", async ({
    browser,
    isMobile,
  }) => {
    const { ada, bob, close } = await twoPeople(browser, isMobile);
    try {
      await followFromList(bob, "Ada");
      await expect(bar(bob)).toContainText("Following Ada.");
      await expect(bob.locator(".vt-live-frame")).toBeAttached();

      // Ada's caret goes to the end.
      await ada.locator(".cm-content").click();
      await ada.keyboard.press("Shift+G");
      await expect.poll(() => equationInView(bob, 40)).toBe(true);
      await expect.poll(() => scrollTop(bob, ".cm-scroller")).toBeGreaterThan(800);

      // Her own preview went along. She scrolls only that, part of the way up
      // and then to the top. Bob's panes both move.
      await expect.poll(() => equationInView(ada, 40)).toBe(true);
      await wheelOver(ada, ".latex-preview", -1_500);
      await expect.poll(() => equationInView(bob, 40)).toBe(false);
      await wheelOver(ada, ".latex-preview", -20_000);
      await expect.poll(() => equationInView(bob, 1)).toBe(true);
      await expect.poll(() => scrollTop(bob, ".cm-scroller")).toBeLessThan(40);

      // Bob scrolls: he is on his own again.
      await wheelOver(bob, ".latex-preview", 300);
      await expect(bar(bob)).toHaveCount(0);
      await wheelOver(ada, ".latex-preview", 20_000);
      await bob.waitForTimeout(600);
      expect(await scrollTop(bob, ".latex-preview")).toBeLessThan(700);

      // Escape stops, and so does typing.
      await followFromList(bob, "Ada");
      await expect(bar(bob)).toBeVisible();
      await bob.keyboard.press("Escape");
      await expect(bar(bob)).toHaveCount(0);

      await followFromList(bob, "Ada");
      await expect(bar(bob)).toBeVisible();
      await bob.locator(".cm-content").focus();
      await bob.keyboard.type("i");
      await expect(bar(bob)).toHaveCount(0);
      await bob.keyboard.press("Escape");
    } finally {
      await close();
    }
  });

  test("the note and undo are untouched, and leaving is noticed", async ({
    browser,
  }) => {
    const { ada, bob, close } = await twoPeople(browser);
    try {
      const before = await editorDocText(bob);
      await followFromList(bob, "Ada");
      await expect(bar(bob)).toContainText("Following Ada.");
      // Ada cannot follow back.
      await followFromList(ada, "Bob");
      await expect(ada.getByText(/Bob is following you/)).toBeVisible();
      await expect(bar(ada)).toHaveCount(0);
      expect(await editorDocText(bob)).toBe(before);

      await ada.close();
      await expect(bar(bob)).toContainText("Waiting for Ada");
      await expect(bob.getByText(/Ada left/)).toBeVisible();
      await expect(bar(bob)).toHaveCount(0);
    } finally {
      await close();
    }
  });

  test("an invitation is accepted, counted and ended", async ({ browser }) => {
    const { ada, bob, close } = await twoPeople(browser);
    try {
      await ada.getByRole("button", { name: /\d online/i }).click();
      await ada.getByRole("button", { name: /ask everyone/i }).click();
      await expect(bar(ada)).toContainText("0 of 1 following");

      const invite = bob.locator(".vt-live-invite");
      await expect(invite).toContainText("Ada asks everyone to follow along");
      await expect(bar(bob)).toHaveCount(0);
      await invite.getByRole("button", { name: "Follow" }).click();
      await expect(bar(bob)).toContainText("Following Ada.");
      await expect(bar(ada)).toContainText("1 of 1 following");

      await bar(ada).getByRole("button", { name: "Stop" }).click();
      await expect(bar(bob)).toHaveCount(0);
      await expect(bob.getByText(/Ada finished presenting/)).toBeVisible();
    } finally {
      await close();
    }
  });

  test("pointing rings the equation for everyone, by mouse or keyboard", async ({
    browser,
  }) => {
    const { ada, bob, close } = await twoPeople(browser);
    try {
      await ada
        .locator(".latex-preview .vt-tex-src")
        .nth(1)
        .click({ modifiers: ["Alt"] });
      const ring = bob.getByTestId("live-pointer");
      await expect(ring).toBeVisible();
      await expect(ring).toContainText("Ada");
      await expect(
        bob.getByRole("status").filter({ hasText: "Ada is pointing at equation 2." }),
      ).toBeAttached();
      const target = await bob
        .locator(".latex-preview .vt-tex-src")
        .nth(1)
        .boundingBox();
      const box = await ring.boundingBox();
      expect(box!.y).toBeLessThan(target!.y + target!.height);
      expect(box!.y + box!.height).toBeGreaterThan(target!.y);
      await expect(ring).toHaveCount(0, { timeout: 8_000 });

      // Keyboard only, at one Bob cannot see: he gets a way to it.
      await ada.locator(".cm-content").click();
      await ada.keyboard.press("Shift+G");
      await expect.poll(() => equationInView(ada, 40)).toBe(true);
      expect(await equationInView(bob, 40)).toBe(false);
      await ada.keyboard.press("ControlOrMeta+k");
      const palette = ada.getByRole("dialog", { name: /command/i });
      await palette.getByRole("combobox").fill("point at an equation");
      await expect(palette.getByRole("option")).toHaveCount(1);
      await ada.keyboard.press("Enter");
      await expect(ada.getByRole("group", { name: /point at an equation/i })).toBeFocused();
      for (let i = 0; i < 45; i += 1) await ada.keyboard.press("ArrowDown");
      await ada.keyboard.press("Enter");
      const show = bob.getByRole("button", { name: /Ada is pointing further down/ });
      await show.click();
      await expect.poll(() => equationInView(bob, 40)).toBe(true);
      await ada.keyboard.press("Escape");
      await expect(bar(ada)).toHaveCount(0);
    } finally {
      await close();
    }
  });

  test("a view-only guest can follow but not present", async ({ browser }) => {
    const ownerContext = await browser.newContext();
    const guestContext = await browser.newContext({
      viewport: { width: 900, height: 500 },
    });
    const owner = await ownerContext.newPage();
    const guest = await guestContext.newPage();
    try {
      await prepareApp(owner, { displayName: "Ada" });
      await prepareApp(guest, { displayName: "Guest" });
      await owner.goto("/");
      await waitConnected(owner);
      await owner.getByRole("button", { name: /share room/i }).click();
      await owner.getByRole("button", { name: /copy view-only link/i }).click();
      const link = () => owner.evaluate(() => navigator.clipboard.readText());
      await expect.poll(link).toContain("#view=");
      await guest.goto(await link());
      await waitConnected(guest);
      await expect(owner.getByText(/2 online/i)).toBeVisible();
      await guest.getByRole("button", { name: /\d online/i }).click();
      await expect(guest.getByRole("button", { name: /ask everyone/i })).toHaveCount(0);
      await guest.getByRole("button", { name: "Follow Ada" }).last().click();
      await expect(bar(guest)).toContainText("Following Ada.");
    } finally {
      await ownerContext.close();
      await guestContext.close();
    }
  });

  test("Forge can follow too", async ({ browser, isMobile }) => {
    test.skip(isMobile, "same code as Studio");
    const room = `live-forge-${Date.now().toString(16)}`;
    const a = await (await browser.newContext()).newPage();
    const b = await (await browser.newContext()).newPage();
    try {
      await openForge(a, { room, displayName: "Ada" });
      await openForge(b, { room, displayName: "Bob" });
      await waitConnected(a);
      await waitConnected(b);
      await followFromList(b, "Ada");
      await expect(bar(b)).toContainText("Following Ada.");
    } finally {
      await a.context().close();
      await b.context().close();
    }
  });
});
