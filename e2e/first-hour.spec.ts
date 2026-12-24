import { expect, test, type Locator, type Page } from "@playwright/test";
import { joinStudioRoom, prepareApp } from "./helpers";

/** True when a click in the middle of the button lands on the button. */
const isOnTop = (button: Locator) =>
  button.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return el === hit || el.contains(hit);
  });

async function writeBadMaths(page: Page) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("ggVGc");
  await page.keyboard.type("\\[ \\nope \\]");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Next line.");
}

test.describe("the first hour", () => {
  for (const view of ["Live", "Split"]) {
    test(`Explain and Fix are clear of the dock in ${view}`, async ({ page }) => {
      await joinStudioRoom(page);
      await page.getByRole("button", { name: view, exact: true }).click();
      await writeBadMaths(page);
      const strip = page.getByRole("region", { name: "Math diagnostics" });
      for (const name of ["Explain", "Fix"]) {
        const button = strip.getByRole("button", { name });
        await expect(button).toBeVisible();
        await expect.poll(() => isOnTop(button)).toBe(true);
      }
    });
  }

  test("the welcome step says in plain words how to write, then hands over the editor", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "no keyboard to hand over to");
    await prepareApp(page, { onboardingSeen: false });
    await page.goto(`/?room=fh-${Date.now().toString(16)}`);
    const dialog = page.getByRole("dialog", { name: /welcome to vimtex/i });
    await expect(dialog.getByText(/press i to write/i)).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText(/ephemeral|buffer|katex/i)).toHaveCount(0);
    await dialog.getByRole("textbox").fill("Sam");
    await page.keyboard.press("Enter");
    await expect(page.locator(".cm-content")).toBeFocused();
  });

  test("the room menu's labels don't run into each other", async ({ page }) => {
    await joinStudioRoom(page);
    await page.getByRole("button", { name: "Room menu" }).click();
    const item = page.getByRole("menuitem", { name: /templates/i });
    const label = await item.locator(".vt-header-menu__label").boundingBox();
    const hint = await item.locator(".vt-header-menu__hint").boundingBox();
    expect(label!.x + label!.width).toBeLessThanOrEqual(hint!.x);
  });
});
