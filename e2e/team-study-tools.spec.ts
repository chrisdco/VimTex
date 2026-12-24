import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { openStudioChat, prepareApp, waitConnected } from "./helpers";

/** The study tools in a team room, with the team's own macros. */
const HEADERS = { "x-vimtex-team": "1" };
const NOTE = [
  "## The shape",
  "",
  "$$y = \\sq{x} - 1$$",
  "",
  "Then we expand it:",
  "",
  "\\[ \\begin{aligned} y &= \\sq{x} + \\sq{a} \\\\ y &= \\sq{x} + \\sq{b} \\\\ y &= \\sq{b} \\end{aligned} \\]",
  "",
].join("\n");

async function teamWithMacro(request: APIRequestContext) {
  const made = await request.post("/api/teams", {
    headers: HEADERS,
    data: { name: "Analysis lab", myName: "Ines" },
  });
  const { id } = (await made.json()) as { id: string };
  await request.post(`/api/teams/${id}/library/macros`, {
    headers: HEADERS,
    data: { macros: [{ name: "sq", args: 1, body: "\\left( #1 \\right)^{2}", note: "" }] },
  });
  const res = await request.post(`/api/teams/${id}/rooms`, {
    headers: HEADERS,
    data: { title: "Scratch", text: NOTE },
  });
  const { room } = (await res.json()) as { room: { id: string } };
  return { team: id, room: room.id };
}

async function open(page: Page, at: { team: string; room: string }) {
  await page.goto(`/?room=${at.room}&team=${at.team}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 30_000 });
  await waitConnected(page);
}

for (const theme of ["light", "dark"] as const) {
  test(`team macros work in the graph, the player and the test (${theme})`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await prepareApp(page, { displayName: "Ines", editorMode: "standard" });
    await page.addInitScript((t) => localStorage.setItem("vimtex:studioAppearance", t), theme);
    const at = await teamWithMacro(page.request);
    await open(page, at);
    const preview = page.locator(".latex-preview").first();
    if (!(await preview.isVisible())) {
      await page.getByRole("button", { name: /^(preview|read)$/i }).first().click();
    }
    await expect(preview.locator(".katex").first()).toBeVisible();
    await expect(preview.locator(".math-error")).toHaveCount(0);

    const equation = preview.locator(".katex-display-wrap").first();
    if (info.project.name === "mobile") await equation.tap();
    else await equation.hover();
    await page.getByRole("button", { name: /graph/i }).first().click();
    await expect(page.locator(".vt-graph .curve")).toBeVisible();
    await page.screenshot({ path: info.outputPath(`graph-${theme}.png`) });

    if (info.project.name === "desktop") {
      await page.locator(".vt-graph").getByRole("button", { name: "Close the graph" }).click();
      await page.locator(".cm-line", { hasText: "- 1" }).click();
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("combobox").fill("graph the equation");
      await page.keyboard.press("Enter");
      await expect(page.locator(".vt-graph .curve")).toBeVisible();
    }

    await page.evaluate(() => window.dispatchEvent(new Event("vimtex:play-steps")));
    const player = page.getByRole("dialog", { name: "Play steps" });
    await player.getByRole("button", { name: "Pause" }).click();
    await player.getByRole("button", { name: "Next" }).click();
    await expect(player.locator("li").nth(1).locator(".katex")).toBeVisible();
    await expect(player.locator(".math-error")).toHaveCount(0);
    // What is new is coloured, inside the macro too.
    await expect(player.locator('li [style*="color"]').first()).toBeAttached();
    await page.screenshot({ path: info.outputPath(`steps-${theme}.png`) });
    if (theme === "light" && info.project.name === "desktop") {
      // The video draws each line once more, and stops at one it can't draw.
      await player.getByLabel("Speed").selectOption("2");
      const saved = page.waitForEvent("download", { timeout: 40_000 });
      await player.getByRole("button", { name: "Save as video" }).click();
      const file = await saved;
      await file.saveAs(info.outputPath("video.bin"));
    }
    await player.getByRole("button", { name: "Close" }).click();

    await page.getByRole("button", { name: "Test yourself" }).first().click();
    const quiz = page.getByRole("dialog", { name: /test yourself/i });
    await expect(quiz).toBeVisible();
    await page.keyboard.press("Space");
    await expect(quiz.locator(".katex").first()).toBeVisible();
    await expect(quiz.locator(".math-error")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`test-${theme}.png`) });
  });
}

test("an answer that is on screen before the team's macros is drawn once they come", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The same code on a phone.");
  await prepareApp(page, { displayName: "Ines", editorMode: "standard" });
  const at = await teamWithMacro(page.request);
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route("**/library/macros", async (route) => {
    await held;
    await route.continue();
  });
  await page.route("**/api/chat", (route) =>
    route.fulfill({
      contentType: "text/plain; charset=utf-8",
      body: "It is \\(\\sq{t}\\), so:\n\n\\[\\sq{t+1}\\]\n\nDone.",
    }),
  );
  await open(page, at);
  await openStudioChat(page);
  const chat = page.getByRole("complementary", { name: /room chat/i });
  await chat.getByPlaceholder(/message/i).fill("@vimothy what is \\(\\sq{t}\\)?");
  await chat.getByRole("button", { name: /send message/i }).click();
  await expect(chat.getByText("Done.")).toBeVisible();
  const answer = chat.locator(".vt-answer").last();
  await expect(answer.locator(".katex")).toHaveCount(0);
  letGo();
  await expect(answer.locator(".katex")).toHaveCount(2);
  await expect(chat.locator(".vt-chat-math--error")).toHaveCount(0);
});
