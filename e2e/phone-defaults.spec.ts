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
