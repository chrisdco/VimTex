import { expect, test } from "@playwright/test";
import { prepareApp } from "./helpers";

test("phones start in Standard mode and can reach Split", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone-only default");
  await prepareApp(page, { editorMode: "auto", displayName: "Tester" });
  await page.goto("/");
  await expect(page.locator(".cm-editor")).toBeVisible();
  await expect(page.getByText("STANDARD").first()).toBeVisible();

  const split = page.getByRole("button", { name: "Split", exact: true });
  await split.click();
  await expect(split).toHaveAttribute("aria-pressed", "true");
});

test.describe("the keys someone starts with", () => {
  test.beforeEach(({ isMobile }) => test.skip(isMobile, "laptops"));

  test("a new person is asked their name, then types straight away, next visit too", async ({ page }) => {
    await prepareApp(page, { editorMode: "auto", onboardingSeen: false });
    await page.goto(`/?room=keys-${Date.now().toString(16)}`);
    const welcome = page.getByRole("dialog", { name: /welcome to vimtex/i });
    await expect(welcome.getByText(/just type/i)).toBeVisible({ timeout: 20_000 });
    await welcome.getByRole("textbox").fill("Sam");
    await page.keyboard.press("Enter");
    await expect(page.getByText("STANDARD").last()).toBeVisible();
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("igloo");
    await expect(page.locator(".cm-content")).toHaveText("igloo");

    await page.reload();
    await expect(page.getByText("STANDARD").last()).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => localStorage.getItem("vimtex:displayName"))).toBe("Sam");
  });

  test("someone who used it before keeps Vim", async ({ page }) => {
    await prepareApp(page, { editorMode: "auto", displayName: "Tester" });
    await page.goto(`/?room=keys-${Date.now().toString(16)}`);
    await expect(page.getByText("NORMAL").last()).toBeVisible({ timeout: 20_000 });
  });
});
