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

  test("an editor that loads late does not take focus from Share", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "keyboard path");
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let held = 0;
    await page.route("**/_next/static/chunks/*.js", async (route) => {
      const response = await route.fetch();
      if ((await response.text()).includes("vtComment")) {
        held += 1;
        await released;
      }
      await route.fulfill({ response });
    });
    await prepareApp(page, { displayName: "Tester" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    const share = page.locator(".vt-studio-dock").getByRole("button", {
      name: "Share room",
    });
    await share.click();
    const dialog = page.getByRole("dialog", { name: "Share room" });
    await expect(
      dialog.getByRole("button", { name: /copy edit link/i }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(share).toBeFocused();
    expect(held).toBe(1);
    await expect(page.locator(".cm-editor")).toHaveCount(0);

    release();
    await expect(page.locator(".cm-editor")).toBeVisible();
    // The editor takes focus a frame after it appears.
    await page.waitForTimeout(300);
    await expect(share).toBeFocused();
  });

  test("the editor takes focus when nothing else was used", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "keyboard path");
    await prepareApp(page, { displayName: "Tester" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    await expect(page.locator(".cm-content")).toBeFocused({ timeout: 20_000 });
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

test.describe("rendered page", () => {
  test("headings and whole equations render, edits patch one block", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "keyboard path");
    await prepareApp(page, { displayName: "Tester", editorMode: "standard" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    const preview = page.locator(".latex-preview");
    await expect(preview.locator("h1")).toHaveText("VimTex", {
      timeout: 20_000,
    });
    // The starter note's integral used to stop at `\,`.
    const prose = await preview.evaluate((el) => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll(".katex").forEach((math) => math.remove());
      return copy.textContent;
    });
    expect(prose).not.toContain("\\,");
    expect(prose).not.toContain("dx");

    const display = await preview.locator(".katex").last().elementHandle();
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("End");
    await page.keyboard.type(" notes");
    await expect(preview.locator("h1")).toHaveText("VimTex notes");
    // Untouched math is the same element, not a re-render.
    expect(await display!.evaluate((el) => el.isConnected)).toBe(true);
  });
});

test.describe("light themes", () => {
  test("the room menu follows the theme", async ({ page }) => {
    await prepareApp(page, { displayName: "Tester" });
    await page.addInitScript(() => localStorage.setItem("vimtex:studioAppearance", "light"));
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    await page.getByRole("button", { name: "Room menu" }).click();
    const lightness = (el: Element, of: string) =>
      Math.max(...getComputedStyle(el).getPropertyValue(of).match(/\d+/g)!.slice(0, 3).map(Number));
    const menu = page.getByRole("menu");
    await expect.poll(() => menu.evaluate(lightness, "background-color")).toBeGreaterThan(200);
    await expect(menu.getByRole("menuitem").first()).toBeVisible();
    expect(await menu.getByRole("menuitem").first().evaluate(lightness, "color")).toBeLessThan(100);
  });

  test("Share follows the theme and opens from the empty chat", async ({
    page,
  }) => {
    await prepareApp(page, { displayName: "Tester" });
    await page.goto(`/?room=dp-${Date.now().toString(16)}`);
    await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
    await page.locator(".ui-studio").evaluate((el) => {
      el.setAttribute("data-vt-appearance", "light");
    });
    await openStudioChat(page);
    const share = page.getByRole("button", { name: "Share the room" });
    await expect(share).toBeInViewport();
    await share.click();
    const dialog = page.getByRole("dialog", { name: "Share room" });
    await expect(dialog).toBeVisible();
    const inTheme = await dialog.evaluate((el) => !!el.closest(".ui-studio"));
    expect(inTheme).toBe(true);
  });
});

test.describe("room links", () => {
  test("a room link has its own title and stays out of search", async ({
    request,
  }) => {
    const shared = await (await request.get("/?room=dp-meta")).text();
    expect(shared).toContain("<title>VimTex — shared room</title>");
    expect(shared).toMatch(/name="robots" content="noindex"/);
    const home = await (await request.get("/")).text();
    expect(home).not.toContain("shared room");
  });
});
