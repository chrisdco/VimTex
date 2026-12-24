import { expect, test, type Page } from "@playwright/test";
import { prepareApp, waitConnected } from "./helpers";

async function openRoom(page: Page, url: string, name: string) {
  await prepareApp(page, { variant: "studio", displayName: name });
  await page.goto(url);
  await expect(page.locator(".cm-content")).toBeAttached({ timeout: 30_000 });
  await waitConnected(page);
  if ((await page.locator(".latex-preview").count()) === 0) {
    await page.keyboard.press("ControlOrMeta+Shift+V");
  }
  await expect(page.locator(".latex-preview")).toBeVisible();
}

async function draw(page: Page, points: Array<[number, number]>) {
  const box = (await page.locator(".vt-sketch-canvas").boundingBox())!;
  const at = ([x, y]: [number, number]) =>
    [box.x + x * box.width, box.y + y * box.height] as const;
  await page.mouse.move(...at(points[0]!));
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(...at(point), { steps: 6 });
  await page.mouse.up();
}

test("draw a sketch together; view-only can look but not draw", async ({
  page,
  browser,
  request,
}, info) => {
  test.setTimeout(120_000);
  const room = `sketch-${Date.now().toString(16)}`;
  const caps = await request.post(`/api/rooms/${room}/capabilities`, {
    data: { includeViewToken: true },
  });
  const { edit, viewToken } = await caps.json();
  await openRoom(page, `/?room=${room}#edit=${edit}`, "Ada");

  const options = info.project.use;
  const other = await browser.newContext({ viewport: options.viewport });
  const bob = await other.newPage();
  await openRoom(bob, `/?room=${room}#edit=${edit}`, "Bob");
  const looking = await browser.newContext({ viewport: options.viewport });
  const viewer = await looking.newPage();
  await openRoom(viewer, `/?room=${room}#view=${viewToken}`, "Viewer");

  await page.getByRole("button", { name: "Add a sketch" }).click();
  const dialog = page.getByRole("dialog", { name: "Sketch" });
  await expect(dialog).toBeVisible();
  await expect(bob.locator(".vt-sketch-empty")).toBeVisible();

  await draw(page, [[0.15, 0.8], [0.5, 0.15], [0.85, 0.8], [0.15, 0.8]]);
  const paths = (who: Page) => who.locator(".latex-preview .vt-sketch path");
  await expect(paths(bob)).toHaveCount(1);
  await expect(paths(viewer)).toHaveCount(1);

  // Bob draws in the same sketch; Ada's undo leaves his line alone.
  const edits = bob.getByRole("button", { name: "Edit", exact: true });
  await bob.locator(".vt-sketch").hover();
  await edits.click();
  await bob.getByRole("button", { name: "Blue pen" }).click();
  await draw(bob, [[0.2, 0.3], [0.4, 0.5]]);
  await expect(dialog.locator(".vt-sketch-canvas path")).toHaveCount(2);
  await page.getByRole("button", { name: "Red pen" }).click();
  await draw(page, [[0.6, 0.2], [0.9, 0.2]]);
  await expect(paths(viewer)).toHaveCount(3);
  if (process.env.SKETCH_SHOTS) {
    await page.screenshot({ path: `${process.env.SKETCH_SHOTS}/sketch-open-${info.project.name}.png` });
  }
  await dialog.getByRole("button", { name: "Undo" }).click();
  await expect(paths(viewer)).toHaveCount(2);
  await dialog.getByRole("button", { name: "Eraser" }).click();
  await draw(page, [[0.5, 0.75], [0.5, 0.85]]);
  await expect(paths(viewer)).toHaveCount(1);
  await expect(paths(viewer)).toHaveAttribute("stroke", "#3b82f6");
  await dialog.getByRole("button", { name: "Undo" }).click();
  await expect(paths(viewer)).toHaveCount(2);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  if (process.env.SKETCH_SHOTS) {
    await page.screenshot({ path: `${process.env.SKETCH_SHOTS}/sketch-note-${info.project.name}.png` });
  }

  await viewer.locator(".vt-sketch").hover();
  await expect(viewer.locator(".vt-sketch-edit")).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Add a sketch" })).toHaveCount(0);

  // Saved with the note.
  await page.reload();
  await expect(paths(page)).toHaveCount(2, { timeout: 30_000 });
  await other.close();
  await looking.close();
});
