import { expect, test, type Page } from "@playwright/test";
import { prepareApp } from "./helpers";

const NOTE = String.raw`# The Gaussian integral

\[ I = \int_{-\infty}^{\infty} e^{-x^2}\,dx \]  % what we are after
\[ I^2 = \pi \]  % the bracket is one half
Last line`;

const source = (page: Page) =>
  page.evaluate(() => {
    const content = document.querySelector(".cm-content") as unknown as {
      cmTile?: { root: { view: { state: { doc: { toString(): string } } } } };
      cmView?: { rootView: { view: { state: { doc: { toString(): string } } } } };
    };
    const view = content.cmTile?.root.view ?? content.cmView?.rootView.view;
    return view!.state.doc.toString();
  });

async function openNote(page: Page, room: string, name = "Tester") {
  await prepareApp(page, { displayName: name });
  await page.addInitScript(() =>
    localStorage.setItem("vimtex:viewMode", "realtime"),
  );
  await page.goto(room.startsWith("http") ? room : `/?room=${room}`);
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 20_000 });
}

async function writeNote(page: Page) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("ggdGi");
  await page.keyboard.insertText(NOTE);
  await page.keyboard.press("Escape");
  await expect.poll(() => source(page)).toBe(NOTE);
}

async function command(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder(/search|command/i).fill(text);
  await page.getByRole("option", { name: new RegExp(text, "i") }).click();
}

test("reading width is off by default and never changes the source", async ({
  page,
}) => {
  await openNote(page, `rw-${Date.now().toString(16)}`);
  await writeNote(page);
  const comments = page.locator(".cm-reading-comment");
  await expect(page.locator(".cm-math-display")).toHaveCount(2);
  await expect(comments).toHaveCount(0);

  await command(page, "turn on reading width");
  await expect(comments).toHaveCount(2);
  expect(await source(page)).toBe(NOTE);

  const equation = (await page.locator(".cm-math-display").first().boundingBox())!;
  const comment = (await comments.first().boundingBox())!;
  const phone = page.viewportSize()!.width < 768;
  if (phone) {
    expect(comment.y).toBeGreaterThan(equation.y + equation.height / 2);
  } else {
    expect(comment.x).toBeGreaterThanOrEqual(equation.x + equation.width - 1);
    expect(comment.y).toBeLessThan(equation.y + equation.height);
    expect((await page.locator(".cm-content").boundingBox())!.width).toBeLessThan(800);
  }

  // The choice is kept for the next visit.
  await page.reload();
  await expect(comments).toHaveCount(2, { timeout: 20_000 });
  await command(page, "turn off reading width");
  await expect(comments).toHaveCount(0);
  expect(await source(page)).toBe(NOTE);
});

test("Vim motions and edits work on a comment beside its equation", async ({
  page,
}) => {
  await openNote(page, `rw-${Date.now().toString(16)}`);
  await writeNote(page);
  await command(page, "turn on reading width");
  const comments = page.locator(".cm-reading-comment");
  await expect(comments).toHaveCount(2);

  // On the equation its TeX opens and the line is plain source again.
  await page.locator(".cm-content").focus();
  await page.keyboard.type("gg2j0");
  await expect(comments).toHaveCount(1);
  await expect(page.locator(".cm-activeLine")).toContainText("\\int");
  // At the end of the line the comment is beside the equation, caret in it.
  await page.keyboard.type("$");
  await expect(comments).toHaveCount(2);
  const box = (await comments.first().boundingBox())!;
  // The caret is drawn a frame after the comment moves.
  const cursor = page.locator(".cm-fat-cursor");
  await expect.poll(async () => (await cursor.boundingBox())?.x).toBeGreaterThanOrEqual(box.x - 2);
  const caret = (await cursor.boundingBox())!;
  expect(caret.x).toBeLessThanOrEqual(box.x + box.width + 2);
  expect(caret.y).toBeGreaterThanOrEqual(box.y - 4);
  expect(caret.y).toBeLessThanOrEqual(box.y + box.height + 4);

  await page.keyboard.type("A today");
  await page.keyboard.press("Escape");
  await page.keyboard.type("j$bcwwhole");
  await page.keyboard.press("Escape");
  expect(await source(page)).toBe(
    NOTE.replace("we are after", "we are after today").replace(
      "one half",
      "one whole",
    ),
  );

  // A click lands on the character under the pointer, and a visual selection
  // from there to the next line takes exactly that text.
  const text = (await comments.first().boundingBox())!;
  await page.mouse.click(text.x + text.width / 2, text.y + 8);
  await expect(comments).toHaveCount(2);
  await page.keyboard.type("F%vjd");
  const rest = await source(page);
  expect(rest.split("\n")).toHaveLength(4);
  expect(rest).toContain("e^{-x^2}\\,dx \\]  ");
  expect(rest).not.toContain("what we are after");
  await page.keyboard.press("u");
  await expect.poll(() => source(page)).toContain("what we are after today");
});

test("arrow keys cross equation lines and a peer's caret stays on the line", async ({
  page,
  browser,
}) => {
  await openNote(page, `rw-${Date.now().toString(16)}`);
  await writeNote(page);
  await command(page, "turn on reading width");
  await page.locator(".cm-content").focus();
  await page.keyboard.type("ggi");
  const text = () => page.locator(".cm-activeLine").innerText();
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowDown");
  await expect.poll(text).toContain("Last line");
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowUp");
  await expect.poll(text).toContain("Gaussian");

  const other = await browser.newContext();
  const peer = await other.newPage();
  await openNote(peer, page.url(), "Peer");
  await expect.poll(() => source(peer)).toBe(NOTE);
  await peer.locator(".cm-content").click();
  await peer.keyboard.press("Escape");
  await peer.keyboard.type("gg2j$i");
  const caret = page.locator(".cm-reading-comment .cm-ySelectionCaret");
  await expect(caret).toHaveCount(1);
  // At the very end of the line it is drawn after the comment, level with it.
  await peer.keyboard.press("End");
  const line = page.locator(".cm-reading-equation").nth(0);
  await expect(line.locator(".cm-ySelectionCaret")).toHaveCount(1);
  await expect(caret).toHaveCount(0);
  const box = (await line.boundingBox())!;
  const end = (await line.locator(".cm-ySelectionCaret").boundingBox())!;
  expect(end.y).toBeGreaterThanOrEqual(box.y - 2);
  expect(end.y + end.height).toBeLessThanOrEqual(box.y + box.height + 2);
  await other.close();
});
