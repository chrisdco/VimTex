import { expect, test, type Page } from "@playwright/test";
import { prepareApp } from "./helpers";

const NOTE = [
  "# Expanding a square",
  "\\[ y = (x+1)^2 - x \\]",
  "Expand the bracket.",
  "\\[ = x^2 + 2x + 1 - x \\]",
  "Collect like terms.",
  "\\[ = x^2 + 3x + 1 \\]",
].join("\n");

const SHOTS = process.env.PLAY_STEPS_SHOTS;

async function open(page: Page, note: string) {
  await prepareApp(page, { displayName: "Tester", editorMode: "standard" });
  await page.goto(`/?room=play-${Date.now().toString(16)}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(note);
}

/** From the command palette, which every layout has. */
async function play(page: Page) {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette.locator("input")).toBeFocused();
  await page.keyboard.insertText("play steps");
  await palette.getByText("Play steps", { exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Play steps" })).toBeVisible();
}

for (const [name, viewport] of [
  ["desktop", { width: 1280, height: 800 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test.describe(`Play steps on ${name}`, () => {
    test.use({ viewport, deviceScaleFactor: 2 });

    test("shows one line at a time and stays put while the note changes", async ({ page }) => {
      await open(page, NOTE);
      await play(page);
      const player = page.getByRole("dialog", { name: "Play steps" });
      const lines = player.locator(".vt-play__lines li");
      await page.keyboard.press("Space");
      await expect(player.getByRole("button", { name: "Play", exact: true })).toBeVisible();
      await expect(lines).toHaveCount(1);

      await page.keyboard.press("ArrowRight");
      await expect(lines).toHaveCount(2);
      await expect(player.locator(".vt-play__caption")).toHaveText("Expand the bracket.");
      await expect(lines.last().locator('[style*="color:#0a0b0c"]').first()).toBeVisible();
      if (SHOTS) {
        await page.waitForTimeout(700);
        await page.screenshot({ path: `${SHOTS}/play-${name}.png` });
      }
      await page.keyboard.press("ArrowRight");
      await expect(player.locator(".vt-play__slip")).toHaveText(/^Does not hold, for example/);
      await page.keyboard.press("ArrowLeft");
      await expect(lines).toHaveCount(2);

      const box = await player.boundingBox();
      expect(box!.width).toBeLessThanOrEqual(viewport.width);
      const last = await player.locator(".vt-play__controls").boundingBox();
      expect(last!.y + last!.height).toBeLessThanOrEqual(viewport.height);

      // An edit under the player, as a friend's typing would make.
      await page.evaluate(() => {
        const content = document.querySelector(".cm-content") as HTMLElement & {
          cmTile?: { view?: unknown };
          cmView?: { view?: unknown };
        };
        const view = (content.cmTile?.view ?? content.cmView?.view) as {
          state: { doc: { toString(): string } };
          dispatch(change: unknown): void;
        };
        const at = view.state.doc.toString().indexOf("3x");
        view.dispatch({ changes: { from: at, to: at + 2, insert: "x" } });
      });
      await expect(player.getByText("The note changed.")).toBeVisible();
      await expect(lines).toHaveCount(2);
      await player.getByRole("button", { name: "Start again" }).click();
      await expect(player.getByText("Line 1 of 3")).toBeVisible();
      await expect(player.getByText("The note changed.")).toHaveCount(0);

      await page.keyboard.press("Escape");
      await expect(player).toHaveCount(0);
      const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
      if (!touch) await expect(page.locator(".cm-content")).toBeFocused();
    });
  });
}

test("the button shows only when there is something to play, and plays by itself", async ({ page }) => {
  await page.addInitScript(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    speechSynthesis.getVoices = () => [{ name: "Test" } as SpeechSynthesisVoice];
    speechSynthesis.speak = (speech) => void said.push(speech.text);
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "\\[ x = 1 \\]");
  const split = page.getByRole("button", { name: /^split$/i });
  if (await split.count()) await split.first().click();
  const button = page.locator(".vt-play-steps");
  await expect(page.locator(".latex-preview .katex-display-wrap")).toHaveCount(1);
  await expect(button).toHaveCount(0);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("\\[ x = 1 + 1 \\]\n\\[ x = 2 \\]");
  await button.click();
  const aloud = page.getByRole("switch", { name: "Read aloud" });
  await expect(aloud).toHaveAttribute("aria-checked", "false");
  await aloud.click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said))
    .toContain("x equals 1 plus 1");
  await expect(page.getByText("Line 2 of 2")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".vt-play__lines li").last()).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
});

test("saves a derivation as a video, or stops when cancelled", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, NOTE);
  await play(page);
  const player = page.getByRole("dialog", { name: "Play steps" });
  const save = player.getByRole("button", { name: "Save as video" });
  const files: string[] = [];
  page.on("download", (d) => files.push(d.suggestedFilename()));

  await save.click();
  await player.getByRole("button", { name: "Cancel video" }).click();
  await expect(save).toBeVisible();
  expect(files).toEqual([]);

  await player.getByLabel("Speed").selectOption("2");
  const began = Date.now();
  const saved = page.waitForEvent("download", { timeout: 60_000 });
  await save.click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/^derivation\.(mp4|webm)$/);
  if (process.env.PLAY_STEPS_VIDEO) {
    await file.saveAs(process.env.PLAY_STEPS_VIDEO);
    console.log(file.suggestedFilename(), "took", Date.now() - began, "ms");
  }
  await expect(page.locator(".cm-content")).toContainText("Collect like terms.");
});

test("the study windows and the palette follow the light theme", async ({ page }) => {
  await prepareApp(page, { displayName: "Tester", editorMode: "standard" });
  await page.addInitScript(() => localStorage.setItem("vimtex:studioAppearance", "light"));
  await page.goto(`/?room=light-${Date.now().toString(16)}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("combobox")).toBeVisible();
  await page.keyboard.press("Escape");
  const split = page.getByRole("button", { name: /^split$/i });
  if (await split.count()) await split.first().click();
  await page.locator(".cm-content").click();
  await page.keyboard.insertText("\\[ \\begin{aligned} y &= x + x \\\\ &= 2x \\end{aligned} \\]\n");

  /** 0 is black paper, 255 is white. */
  const paper = (selector: string) =>
    page.locator(selector).first().evaluate((el) => {
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      ctx.fillStyle = getComputedStyle(el).getPropertyValue("--canvas");
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[1];
    });
  expect(await paper("[role=combobox]")).toBeGreaterThan(200);
  await page.getByRole("button", { name: "Add a sketch" }).click();
  await expect(page.getByRole("dialog", { name: "Sketch" })).toBeVisible();
  expect(await paper(".vt-sketch-dialog")).toBeGreaterThan(200);
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Play steps" }).click();
  await expect(page.locator(".vt-play")).toBeVisible();
  expect(await paper(".vt-play")).toBeGreaterThan(200);
});

test("the preview's tools fit beside its title", async ({ page }) => {
  await prepareApp(page, { displayName: "Tester", editorMode: "standard" });
  await page.goto(`/?room=fit-${Date.now().toString(16)}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
  const split = page.getByRole("button", { name: /^split$/i });
  if (await split.count()) await split.first().click();
  await page.locator(".cm-content").click();
  await page.keyboard.insertText("\\[ \\begin{aligned} y &= x + x \\\\ &= 2x \\end{aligned} \\]\n");
  await expect(page.getByRole("button", { name: "Play steps" })).toBeVisible();
  const gap = await page.getByRole("button", { name: "Add a sketch" }).evaluate((first) => {
    const header = first.closest("header")!;
    const title = header.querySelector("h2")!.getBoundingClientRect();
    const last = [...header.querySelectorAll("button")].at(-1)!.getBoundingClientRect();
    return Math.min(first.getBoundingClientRect().left - title.right, innerWidth - last.right);
  });
  expect(gap).toBeGreaterThanOrEqual(4);
});
