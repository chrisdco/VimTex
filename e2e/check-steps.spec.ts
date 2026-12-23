import { expect, test, type Page } from "@playwright/test";
import { prepareApp } from "./helpers";

const NOTE = [
  "# Expanding a square",
  "\\[ y = (x+1)^2 - x \\]",
  "\\[ = x^2 + 2x + 1 - x \\]",
  "\\[ = x^2 + 3x + 1 \\]",
  "",
  "Now solve this one, and take an area.",
  "\\[ \\begin{aligned} 2x + 3 &= 7 \\\\ 2x &= 4 \\\\ x &= 2 \\end{aligned} \\]",
  "Ducks.",
  "\\[ A = \\int_0^1 z^2 \\, dz \\]",
  "\\[ = \\frac{1}{3} \\]",
].join("\n");

async function openWithNote(page: Page) {
  await prepareApp(page, { displayName: "Tester", editorMode: "standard" });
  await page.goto(`/?room=steps-${Date.now().toString(16)}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
  const split = page.getByRole("button", { name: /^split$/i });
  if (await split.count()) await split.first().click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(NOTE);
  await expect(page.locator(".latex-preview .katex-display-wrap")).toHaveCount(6);
}

test.describe("Check steps", () => {
  test("is off at first, then says beside each line whether it follows", async ({ page }) => {
    await openWithNote(page);
    const button = page.getByRole("button", { name: "Check steps" });
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await page.waitForTimeout(600);
    await expect(page.locator(".vt-step-mark")).toHaveCount(0);

    await button.click();
    const marks = page.locator(".vt-step-mark");
    await expect(marks).toHaveText(["=", "≠", "=", "=", "?"]);
    await expect(marks.nth(1)).toHaveAccessibleName(
      "Does not hold, for example at x = 2: 7 and 11.",
    );
    await expect(marks.nth(3)).toHaveAccessibleName(/^Line 3: Holds at every point tried/);

    // Each row's mark sits lower than the one above it.
    const tops = await marks.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);

    await marks.nth(1).focus();
    await expect(page.locator(".vt-step-tip")).toHaveText(/at x = 2: 7 and 11/);
    if (process.env.STEPS_SHOTS) await page.screenshot({ path: `${process.env.STEPS_SHOTS}-${test.info().project.name}.png` });
    await page.keyboard.press("Escape");
    await expect(page.locator(".vt-step-tip")).toHaveCount(0);

    // Fix the slip: the mark follows the note.
    await page.locator(".cm-line", { hasText: "3x + 1" }).click();
    await page.keyboard.press("End");
    for (let i = 0; i < 9; i += 1) await page.keyboard.press("Backspace");
    await page.keyboard.insertText("x + 1 \\]");
    await expect(marks).toHaveText(["=", "=", "=", "=", "?"]);

    await button.click();
    await expect(marks).toHaveCount(0);
  });

  test("can be turned on from the command palette, and is remembered", async ({ page }) => {
    await openWithNote(page);
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+K");
    const palette = page.getByRole("dialog", { name: /command palette/i });
    await expect(palette).toBeVisible();
    await palette.getByPlaceholder(/type a command/i).fill("check steps");
    await palette.getByRole("option", { name: /step checks/i }).click();
    await expect(page.locator(".vt-step-mark")).toHaveCount(5);
    await page.reload();
    await expect(page.locator(".vt-step-mark")).toHaveCount(5, { timeout: 20_000 });
  });
});
