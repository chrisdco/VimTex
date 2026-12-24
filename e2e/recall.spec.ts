import { expect, test, type Page } from "@playwright/test";
import { prepareApp } from "./helpers";

const NOTE = [
  "# Linear maps",
  "Definition (Kernel). Every vector \\(v\\) with \\(T v = 0\\).",
  "",
  "The rank and nullity of a map add up to:",
  "\\[ \\dim V = \\operatorname{rank} T + \\operatorname{null} T \\]",
  "",
  "**Injective**: only zero is sent to zero.",
].join("\n");

async function openWithNote(page: Page, note = NOTE) {
  await prepareApp(page, { displayName: "Tester", editorMode: "standard" });
  await page.goto(`/?room=recall-${Date.now().toString(16)}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(note);
}

async function openFromPalette(page: Page) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill("test yourself");
  await expect(page.getByRole("option", { selected: true })).toContainText("Test yourself");
  await page.keyboard.press("Enter");
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Test yourself" });
const question = (page: Page) => dialog(page).getByRole("group", { name: "Question" });
const answer = (page: Page) => dialog(page).getByRole("group", { name: "Answer" });

test.describe("Test yourself", () => {
  test("the palette opens empty, not on the last search", async ({ page }) => {
    await openWithNote(page);
    await openFromPalette(page);
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    // What the box holds at the moment it opens, before any later clearing.
    await page.evaluate(() => {
      const box = document.querySelector<HTMLInputElement>("[role=combobox]")!;
      new MutationObserver((_, watch) => {
        if (box.getAttribute("aria-expanded") !== "true") return;
        document.body.dataset.atOpen = `[${box.value}]`;
        watch.disconnect();
      }).observe(box, { attributes: true });
    });
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.locator("body")).toHaveAttribute("data-at-open", "[]");
  });

  test("the palette takes the typing even when the first frame beats it", async ({ page }) => {
    await openWithNote(page);
    // As on a busy machine: a frame that comes before the box is drawn.
    await page.evaluate(() => {
      const real = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (run) => {
        if (!String(run).includes(".focus()")) return real(run);
        queueMicrotask(() => run(performance.now()));
        return 0;
      };
    });
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("combobox")).toBeFocused();
  });

  test("a round with the keyboard, and what was missed comes first next time", async ({ page }) => {
    await openWithNote(page);
    await openFromPalette(page);
    await expect(question(page)).toContainText("Kernel");
    await expect(question(page)).toBeFocused();
    await expect(answer(page)).toHaveCount(0);
    await expect(dialog(page)).toContainText("3 to go");

    // A rating before the answer is seen does nothing.
    await page.keyboard.press("1");
    await expect(question(page)).toContainText("Kernel");
    await page.keyboard.press("Space");
    await expect(answer(page)).toBeFocused();
    await expect(answer(page).locator(".katex").first()).toBeVisible();
    await page.keyboard.press("1");

    await expect(question(page)).toContainText("rank and nullity");
    await page.keyboard.press("Space");
    await page.keyboard.press("2");
    await expect(question(page)).toContainText("Injective");
    await page.keyboard.press("Space");
    await page.keyboard.press("1");
    // The one missed is back in the same round.
    await expect(question(page)).toContainText("rank and nullity");
    await page.keyboard.press("Space");
    await page.keyboard.press("1");

    await expect(dialog(page)).toContainText("You knew 2 of 3.");
    await dialog(page).getByRole("button", { name: /rank and nullity/ }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator(".cm-content")).toBeFocused();
    // The caret is at the equation it came from.
    await page.keyboard.insertText("HERE");
    await expect(page.locator(".cm-content")).toContainText(/HERE\s*(\\\[|dim)/);
    await page.keyboard.press("ControlOrMeta+z");

    await openFromPalette(page);
    await expect(question(page)).toContainText("rank and nullity");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator(".cm-content")).toBeFocused();
  });

  test("the preview button opens it, and typing elsewhere does not move the question", async ({ page, isMobile }) => {
    await openWithNote(page);
    const button = page.getByRole("button", { name: "Test yourself" });
    if (!(await button.isVisible())) {
      await page.getByRole("button", { name: isMobile ? /^(split|preview)$/i : /^split$/i }).first().click();
    }
    await button.click();
    await expect(question(page)).toContainText("Kernel");

    // Inside the shell, or it would miss the light theme.
    await expect(page.locator(".app-shell").getByRole("dialog", { name: "Test yourself" })).toBeVisible();

    // A change to the note, as from a friend.
    const text = await page.locator(".cm-content").evaluate((el) => {
      const view = (el as unknown as { cmTile?: { view: unknown }; cmView?: { view: unknown } });
      const editor = (view.cmTile?.view ?? view.cmView?.view) as {
        state: { doc: { length: number; toString(): string } };
        dispatch(spec: unknown): void;
      };
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: "**Other**: a new thing altogether." } });
      return editor.state.doc.toString();
    });
    expect(text).toContain("Other");
    await page.waitForTimeout(500);
    await expect(question(page)).toContainText("Kernel");
    await dialog(page).getByRole("button", { name: "Show answer" }).click();
    await expect(answer(page)).toContainText("Every vector");

    // It fits the screen, and the buttons are in reach.
    const size = page.viewportSize()!;
    const box = (await dialog(page).getByRole("button", { name: "Again" }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
  });

  test("a note with nothing to ask says what to write", async ({ page }) => {
    await openWithNote(page, "Only some words.");
    await openFromPalette(page);
    await expect(dialog(page)).toContainText("No questions here yet.");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
  });
});
