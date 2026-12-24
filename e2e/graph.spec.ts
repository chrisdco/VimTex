import { expect, test, type Page } from "@playwright/test";
import { prepareApp } from "./helpers";

const NOTE = [
  "# Curves",
  "\\[ y = x^2 - 3x \\]",
  "This one has a pole.",
  "\\[ y = \\frac{1}{x} \\]",
  "And this one is not a function.",
  "\\[ x^2 + y^2 = 1 \\]",
  "Any parabola:",
  "\\[ y = a x^2 + b \\]",
].join("\n");

const wraps = (page: Page) => page.locator(".latex-preview .katex-display-wrap");
const graphButton = (page: Page) => page.getByRole("button", { name: "Graph this equation" });

async function openNote(page: Page) {
  await prepareApp(page, { displayName: "Tester", editorMode: "standard" });
  await page.goto(`/?room=graph-${Date.now().toString(16)}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
  const split = page.getByRole("button", { name: /^split$/i });
  if (await split.count()) await split.first().click();
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(NOTE);
  await expect(wraps(page)).toHaveCount(4);
}

/** Hover, or on a touch screen tap, the equation. */
async function pointAt(page: Page, index: number, mobile: boolean) {
  const maths = wraps(page).nth(index).locator(".katex-html");
  await maths.scrollIntoViewIfNeeded();
  if (mobile) await maths.tap();
  else await maths.hover();
}

async function openGraph(page: Page, index: number, mobile: boolean) {
  await pointAt(page, index, mobile);
  await graphButton(page).click();
  const graph = wraps(page).nth(index).locator(".vt-graph");
  await expect(graph.locator("path.curve")).toHaveAttribute("d", /^M/);
  return graph;
}

const curveOf = (page: Page, index: number) =>
  wraps(page).nth(index).locator("path.curve").getAttribute("d");

test.describe("Graph", () => {
  test("draws a function under its equation, and reads it out", async ({ page, isMobile }) => {
    await openNote(page);
    const before = await page.locator(".cm-content").innerText();
    const graph = await openGraph(page, 0, isMobile);
    const plot = graph.getByRole("slider");
    await expect(plot).toHaveAccessibleName(/Zero at x = 0, 3\. Turns at \(1\.5, −2\.25\)/);

    await plot.focus();
    await page.keyboard.press("ArrowRight");
    await expect(plot).toHaveAttribute("aria-valuetext", /^x = 0\.\d+, y = −/);

    const first = await curveOf(page, 0);
    await graph.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(() => curveOf(page, 0)).not.toBe(first);
    await graph.getByRole("button", { name: "Reset the graph" }).click();
    await expect.poll(() => curveOf(page, 0)).toBe(first);

    // Two fingers moving apart zoom in.
    await plot.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const send = (type: string, pointerId: number, x: number) =>
        el.dispatchEvent(new PointerEvent(type, {
          pointerId, pointerType: "touch", bubbles: true,
          clientX: box.left + x, clientY: box.top + 60,
        }));
      send("pointerdown", 11, 100);
      send("pointerdown", 12, 140);
      send("pointermove", 12, 180);
      send("pointerup", 11, 100);
      send("pointerup", 12, 180);
    });
    await expect(plot).toHaveAccessibleName(/from −?0\.\d+ to/);
    await graph.getByRole("button", { name: "Reset the graph" }).click();
    await expect.poll(() => curveOf(page, 0)).toBe(first);

    // It fits the pane, and one finger on it still scrolls the page.
    const wide = await graph.evaluate((el) => {
      const pane = el.closest(".latex-preview")!;
      return pane.scrollWidth <= pane.clientWidth;
    });
    expect(wide).toBe(true);
    await expect(plot).toHaveCSS("touch-action", "pan-y");

    // Two pieces, one each side of the pole.
    await openGraph(page, 1, isMobile);
    expect((await curveOf(page, 1))!.match(/M/g)).toHaveLength(2);
    expect(await page.locator(".cm-content").innerText()).toBe(before);

    await graph.getByRole("button", { name: "Close the graph" }).click();
    await expect(page.locator(".vt-graph")).toHaveCount(1);
  });

  test("offers nothing for an equation it cannot draw", async ({ page, isMobile }) => {
    await openNote(page);
    await pointAt(page, 0, isMobile);
    await expect(graphButton(page)).toBeVisible();
    await pointAt(page, 2, isMobile);
    await expect(graphButton(page)).toBeHidden();
    await page.waitForTimeout(300);
    await expect(graphButton(page)).toBeHidden();
  });

  test("letters get sliders", async ({ page, isMobile }) => {
    await openNote(page);
    const graph = await openGraph(page, 3, isMobile);
    const a = graph.getByRole("slider", { name: "a", exact: true });
    await expect(a).toHaveValue("1");
    const first = await curveOf(page, 3);
    await a.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(graph.locator("output").first()).toHaveText("a = 0.9");
    await expect.poll(() => curveOf(page, 3)).not.toBe(first);
  });

  test("follows edits, keeps the curve while half typed, closes with its equation", async ({
    page,
    isMobile,
  }) => {
    await openNote(page);
    await openGraph(page, 0, isMobile);
    const first = await curveOf(page, 0);
    await page.locator(".cm-line", { hasText: "x^2 - 3x" }).click();
    await page.keyboard.press("End");
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowLeft");
    await page.keyboard.type(" + ");
    await expect(wraps(page).first()).toHaveAttribute("data-tex", /\+$/);
    await page.waitForTimeout(300);
    expect(await curveOf(page, 0)).toBe(first);
    await page.keyboard.type("2");
    await expect(wraps(page).first().getByRole("slider")).toHaveAccessibleName(
      /Zero at x = 1, 2\./,
    );
    // A line above it, then the equation itself, goes.
    await page.locator(".cm-line", { hasText: "Curves" }).click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("\n\\[ z = 4 \\]");
    await expect(wraps(page)).toHaveCount(5);
    await expect(wraps(page).nth(1).locator("path.curve")).toHaveCount(1);
    await page.locator(".cm-line", { hasText: "3x + 2" }).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    await page.keyboard.press("Backspace");
    await expect(wraps(page)).toHaveCount(4);
    await expect(page.locator(".vt-graph")).toHaveCount(0);
  });

  test("the keyboard opens the graph of the caret's equation, and comes back", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "keys");
    await openNote(page);
    const command = async () => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByPlaceholder(/command/i).fill("graph the equation");
      await page.keyboard.press("Enter");
    };
    const plot = page.locator(".vt-graph-plot");
    await page.keyboard.press("ControlOrMeta+Home");
    await command();
    await expect(page.getByText("Put the cursor in an equation first.")).toBeVisible();
    await expect(page.locator(".cm-content")).toBeFocused();

    for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("End");
    await command();
    await expect(plot).toBeFocused();
    await expect(wraps(page).nth(1).locator("path.curve")).toHaveCount(1);
    await page.waitForTimeout(500);
    await expect(plot).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(plot).toHaveAttribute("aria-valuetext", /^x = /);
    await page.keyboard.press("Escape");
    await expect(plot).toHaveCount(0);
    await expect(page.locator(".cm-content")).toBeFocused();

    // From Live view it opens the preview first.
    await page.getByRole("button", { name: /^live$/i }).click();
    await expect(page.locator(".latex-preview")).toHaveCount(0);
    await page.locator(".cm-content").focus();
    await command();
    await expect(plot).toBeFocused();
    await expect(wraps(page).nth(1).locator("path.curve")).toHaveCount(1);
  });
});
