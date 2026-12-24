import { expect, test } from "@playwright/test";
import { prepareApp } from "./helpers";

for (const variant of ["studio", "forge"] as const) {
  test(`${variant}: warns before a room expires, and lets an editor extend it`, async ({
    page,
    request,
    browser,
  }) => {
    test.setTimeout(120_000);
    const room = `expiry-${variant}-${Date.now().toString(16)}`;
    const caps = await request.post(`/api/rooms/${room}/capabilities`, {
      data: { includeViewToken: true },
    });
    const { edit, viewToken } = await caps.json();
    const patched = await request.patch(`/api/rooms/${room}/meta`, {
      headers: { "x-vimtex-edit": edit },
      data: { ttl: "24h" },
    });
    expect(patched.ok()).toBe(true);

    const viewer = await browser.newContext();
    const view = await viewer.newPage();
    await prepareApp(view, { variant, displayName: "Viewer" });
    await view.goto(`/?room=${room}#view=${viewToken}`);
    const seen = view.locator(".vt-expiry-notice");
    await expect(seen).toContainText("Anyone who can edit it can extend it", {
      timeout: 30_000,
    });
    await expect(seen.getByRole("button", { name: /extend/i })).toHaveCount(0);
    await seen.getByRole("button", { name: "Hide expiry notice" }).click();
    await view.reload();
    await expect(view.locator(".cm-content")).toBeVisible({ timeout: 30_000 });
    await expect(seen).toHaveCount(0);
    await viewer.close();

    await prepareApp(page, { variant, displayName: "Editor" });
    await page.goto(`/?room=${room}#edit=${edit}`);
    const notice = page.locator(".vt-expiry-notice");
    await expect(notice).toContainText("expires in 23 hours", { timeout: 30_000 });
    await notice.getByRole("button", { name: "Extend…" }).click();
    const settings = page.getByRole("dialog", { name: "Room settings" });
    await expect(settings.getByText(/^Expires \d/)).toBeVisible();
    await settings.getByRole("button", { name: "Save" }).click();
    await expect(notice).toHaveCount(0);
  });
}
