import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { prepareApp, waitConnected } from "./helpers";

const HEADERS = { "x-vimtex-team": "1" };

/** A team, signed in as its owner in this browser. */
async function newTeam(request: APIRequestContext): Promise<string> {
  const res = await request.post("/api/teams", {
    headers: HEADERS,
    data: { name: "Analysis lab", myName: "Ines" },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

/** A new team room, opened through the team, with `text` typed into it. */
async function openTeamRoom(page: Page, team: string, text: string) {
  const made = await page.request.post(`/api/teams/${team}/rooms`, {
    headers: HEADERS,
    data: { title: "Scratch", linkPolicy: "view" },
  });
  const { room } = (await made.json()) as { room: { id: string } };
  await page.goto(`/?room=${room.id}&team=${team}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 30_000 });
  await waitConnected(page);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
  return room.id;
}

test.beforeEach(async ({ page }) => {
  await prepareApp(page, { displayName: "Ines", editorMode: "standard" });
});

test("a macro defined in the library is drawn in a team room, and follows changes", async ({
  page,
  browser,
  isMobile,
}) => {
  test.setTimeout(120_000);
  const team = await newTeam(page.request);
  await page.goto(`/team/${team}/library`);

  await page.getByRole("button", { name: "Add macro" }).click();
  const form = page.getByRole("form", { name: "New macro" });
  await form.getByLabel("Name").fill("norm");
  await form.getByLabel("Definition").fill("\\norm{#1}");
  await expect(form.getByRole("alert")).toContainText("uses itself");
  await expect(form.getByRole("button", { name: "Add macro" })).toBeDisabled();
  await form.getByLabel("Definition").fill("\\left\\lVert #1 \\right\\rVert");
  await expect(form.getByRole("combobox")).toHaveValue("1");
  await expect(form.locator(".katex")).toContainText("∥");
  await form.getByRole("button", { name: "Add macro" }).click();

  const row = page.getByRole("button", { name: "Change \\norm" });
  await expect(row).toBeFocused();

  await page.getByRole("button", { name: "Paste many" }).click();
  await page
    .getByLabel("Definitions from a .tex file")
    .fill("\\newcommand{\\eps}{\\varepsilon} % small\n\\usepackage{bm}\n\\DeclareMathOperator{\\tr}{tr}");
  await expect(page.getByRole("region", { name: "Left out" })).toContainText("Line 2");
  await page.getByRole("button", { name: "Add 2 macros" }).click();
  await expect(page.getByRole("list", { name: "Macros" }).getByRole("listitem")).toHaveCount(3);

  const room = await openTeamRoom(page, team, "Let \\norm{x} be small.");
  const drawn = page.locator(".cm-math-widget .katex, .latex-preview .katex").first();
  await expect(drawn).toContainText("∥");
  await expect(page.locator(".cm-math-error, .latex-preview .math-error")).toHaveCount(0);

  // A teammate changes it; this room notices when it is looked at again.
  await page.request.post(`/api/teams/${team}/library/macros`, {
    headers: HEADERS,
    data: { macros: [{ name: "norm", args: 1, body: "|#1|", version: 1 }] },
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(drawn).not.toContainText("∥");
  await expect(drawn).toContainText("∣x∣");

  if (isMobile) return;
  await page.getByRole("button", { name: /^share room$/i }).click();
  await page.getByRole("button", { name: "Write \\norm into the note" }).click();
  await expect(page.locator(".cm-content")).toContainText("% \\newcommand{\\norm}[1]{|#1|}");

  // Someone with only the link, and no team, can now read it too.
  const links = await page.request.post(`/api/teams/${team}/rooms/${room}/links`, { headers: HEADERS });
  const { view } = (await links.json()) as { view: string };
  const stranger = await (await browser.newContext()).newPage();
  await prepareApp(stranger, { displayName: "Sol" });
  await stranger.goto(`/?room=${room}&view=${encodeURIComponent(view)}`);
  await expect(
    stranger.locator(".cm-math-widget .katex, .latex-preview .katex").first(),
  ).toContainText("∣x∣", { timeout: 30_000 });
  await stranger.context().close();
});

test("a room can start from a team template, on the team page and in the editor", async ({ page }) => {
  test.setTimeout(120_000);
  const team = await newTeam(page.request);
  await page.goto(`/team/${team}/library#templates`);
  await page.getByRole("button", { name: "Add template" }).click();
  const form = page.getByRole("form", { name: "New template" });
  await form.getByLabel("Title").fill("Problem sheet");
  await form.getByLabel("Text").fill("# {{course}}\n\n## Problem 1\n");
  await expect(form).toContainText("Asks for course");
  await form.getByRole("button", { name: "Save template" }).click();
  await expect(page.getByRole("heading", { name: "Problem sheet" })).toBeVisible();

  await page.getByRole("button", { name: "Start a room from Problem sheet" }).click();
  const ask = page.getByRole("dialog");
  await ask.getByRole("textbox").fill("Analysis II");
  await ask.getByRole("button", { name: /create|start|use/i }).click();
  await page.waitForURL(new RegExp(`room=.*team=${team}`));
  const rooms = await page.request.get(`/api/teams/${team}/rooms`);
  expect(((await rooms.json()) as { rooms: { title: string }[] }).rooms[0]?.title).toBe("Analysis II");
  await expect(page.locator(".cm-content")).toContainText("Problem 1", { timeout: 30_000 });

  await openTeamRoom(page, team, "Scratch");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: /command palette/i });
  await palette.getByRole("combobox").fill("templates");
  await palette.getByRole("option", { name: /templates/i }).click();
  const picker = page.getByRole("dialog", { name: /new sheet/i });
  await expect(
    picker.getByRole("region", { name: "Templates of Analysis lab" }).getByRole("button"),
  ).toContainText("Problem sheet");
});
