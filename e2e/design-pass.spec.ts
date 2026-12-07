import { expect, test } from "@playwright/test";
import { openStudioChat, prepareApp } from "./helpers";

// Regressions for docs/DESIGN_PASS.md (clear fixes + proposals A–D).

test.describe("first visit", () => {
  test("one welcome step carries the name and the tips", async ({ page }) => {
    await prepareApp(page, { onboardingSeen: false });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);

    const dialog = page.getByRole("dialog", { name: /welcome to vimtex/i });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText("@vimothy", { exact: true })).toBeVisible();

    const name = dialog.getByRole("textbox", { name: /your name/i });
    await expect(name).toBeFocused();
    await name.fill("Tester");
    await dialog.getByRole("button", { name: /^start editing$/i }).click();

    // No second dialog: straight into the editor.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".cm-editor")).toBeVisible();

    await page.reload();
    await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("dialog", { name: /welcome/i })).toHaveCount(0);
  });
});

test.describe("dialogs keep keyboard focus", () => {
  test("Tab stays inside Share and focus returns on close", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "keyboard path");
    await prepareApp(page, { displayName: "Tester" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    const share = page.locator(".vt-studio-dock").getByRole("button", {
      name: "Share room",
    });
    await expect(share).toBeVisible({ timeout: 20_000 });
    await share.click();

    const dialog = page.getByRole("dialog", { name: "Share room" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: /copy edit link/i }),
    ).toBeFocused();
    for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
    expect(
      await page.evaluate(
        () => !!document.activeElement?.closest("[role=dialog]"),
      ),
    ).toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(share).toBeFocused();
  });
});

test.describe("chat layout", () => {
  test("Send stays visible in a narrow desktop chat panel", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop panel width");
    await page.setViewportSize({ width: 1280, height: 800 });
    await prepareApp(page, { displayName: "Tester" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
    await openStudioChat(page);

    const send = page.getByRole("button", { name: "Send message" });
    await expect(send).toBeVisible();
    const box = await send.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(30);
  });

  test("on phones chat takes the preview's place", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "phone layout");
    await prepareApp(page, { displayName: "Tester" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Split", exact: true }).click();
    await expect(page.locator(".vt-studio-preview-pane")).toBeVisible();

    await openStudioChat(page);
    await expect(page.locator(".vt-studio-preview-pane")).toBeHidden();
    // The composer clears the floating dock.
    const field = page.getByRole("textbox", { name: "Chat message" });
    const dock = page.locator(".vt-studio-dock > *").first();
    const fieldBox = await field.boundingBox();
    const dockBox = await dock.boundingBox();
    expect(fieldBox!.y + fieldBox!.height).toBeLessThanOrEqual(dockBox!.y);
  });
});

test.describe("phones", () => {
  test("segmented controls are thumb-sized", async ({ page, isMobile }) => {
    test.skip(!isMobile, "touch sizing");
    await prepareApp(page, { displayName: "Tester" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    const split = page.getByRole("button", { name: "Split", exact: true });
    await expect(split).toBeVisible({ timeout: 20_000 });
    const box = await split.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(35.5);
  });

  test("Standard mode shows absolute line numbers", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "phones default to Standard");
    await prepareApp(page, { editorMode: "standard", displayName: "Tester" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+Home");
    // Absolute numbering: exactly one gutter line reads "1".
    await expect(
      page.locator(".cm-lineNumbers").getByText("1", { exact: true }),
    ).toHaveCount(1);
  });
});
