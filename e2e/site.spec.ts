import { expect, test } from "@playwright/test";

test.describe("front page and manual", () => {
  test("the front page is a note you can edit, and it loads nothing else", async ({
    page,
    baseURL,
    isMobile,
  }) => {
    const outside: string[] = [];
    page.on("request", (r) => {
      if (/^http/.test(r.url()) && !r.url().startsWith(baseURL!)) outside.push(r.url());
    });
    await page.goto("/welcome");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Two people, one page of maths.",
    );
    // Touch screens start with standard keys.
    if (isMobile) await page.getByRole("button", { name: /Turn Vim keys on/ }).click();
    await page.locator(".cm-content").click();
    await page.keyboard.press("Escape");
    await page.keyboard.type("ggwciwThree");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Three people, one page of maths.",
    );
    expect(outside).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
  });

  test("Open a room opens a room, and the pages link to each other", async ({ page }) => {
    await page.goto("/welcome");
    await page.goto("/manual");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Shared maths, without leaving the keyboard",
    );
    await page.getByRole("link", { name: "VimTex", exact: true }).click();
    await expect(page).toHaveURL(/\/welcome$/);
    await page.getByRole("link", { name: "Open a room" }).last().click();
    await expect(page).toHaveURL(/\?room=/);
  });
});
