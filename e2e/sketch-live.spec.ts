import { expect, test, type Page } from "@playwright/test";
import { prepareApp, waitConnected } from "./helpers";


const inEditor = <T>(page: Page, read: string) =>
  page.evaluate((body) => {
    const content = document.querySelector(".cm-content") as unknown as {
      cmTile: { root: { view: unknown } };
    };
    return new Function("view", `return ${body}`)(content.cmTile.root.view);
  }, read) as Promise<T>;
const source = (page: Page) => inEditor<string>(page, "view.state.doc.toString()");
const caretLine = (page: Page) =>
  inEditor<number>(page, "view.state.doc.lineAt(view.state.selection.main.head).number");

async function openLive(page: Page, url: string, opts: { name?: string; vim?: boolean } = {}) {
  await prepareApp(page, {
    displayName: opts.name ?? "Ada",
    editorMode: opts.vim ? "vim" : "standard",
  });
  await page.addInitScript(() => localStorage.setItem("vimtex:viewMode", "realtime"));
  await page.goto(url);
  await expect(page.locator(".cm-content")).toBeAttached({ timeout: 30_000 });
  await waitConnected(page);
}

async function command(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder(/search|command/i).fill(text);
  await page.keyboard.press("Enter");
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

/** Adds a sketch after the caret's line, with one line per given height. */
async function addSketch(page: Page, heights: number[]) {
  await command(page, "Add a sketch");
  await expect(page.getByRole("dialog", { name: "Sketch" })).toBeVisible();
  for (const y of heights) await draw(page, [[0.1, y], [0.9, y]]);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog", { name: "Sketch" })).toHaveCount(0);
}

const live = (page: Page) => page.locator(".cm-content .vt-sketch");
const paths = (page: Page) => page.locator(".cm-content .vt-sketch path");
const shot = (page: Page, name: string) =>
  process.env.SKETCH_SHOTS
    ? page.screenshot({ path: `${process.env.SKETCH_SHOTS}/${name}.png` })
    : null;

async function secret(page: Page, room: string) {
  const caps = await page.request.post(`/api/rooms/${room}/capabilities`, {
    data: { includeViewToken: true },
  });
  return (await caps.json()) as { edit: string; viewToken: string };
}

test("Live view draws a sketch in place and follows other people's strokes", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000);
  const room = `sketchlive-${Date.now().toString(16)}`;
  const { edit, viewToken } = await secret(page, room);
  await openLive(page, `/?room=${room}#edit=${edit}`);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Above \\( x^2 \\)\nBelow\nEnd");
  await page.keyboard.press("ControlOrMeta+Home");
  await addSketch(page, [0.3]);
  await expect(paths(page)).toHaveCount(1);
  await expect(page.locator(".cm-content")).not.toContainText("[sketch:");
  await shot(page, `live-${info.project.name}`);

  const other = await browser.newContext({ viewport: info.project.use.viewport });
  const viewer = await other.newPage();
  await openLive(viewer, `/?room=${room}#view=${viewToken}`, { name: "Viewer" });
  await expect(paths(viewer)).toHaveCount(1);
  await expect(viewer.locator(".vt-sketch-edit")).toHaveCount(0);

  // The button keeps the focus while the drawing under it changes.
  const button = page.locator(".cm-content .vt-sketch-edit");
  await button.focus();
  await page.keyboard.press("Enter");
  await draw(page, [[0.2, 0.7], [0.8, 0.7]]);
  await expect(paths(viewer)).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(paths(page)).toHaveCount(2);
  await expect(button).toBeFocused();

  // Typing elsewhere leaves the drawing's element alone.
  await live(page).evaluate((el) => el.setAttribute("data-same", "1"));
  await page.locator(".cm-line", { hasText: "Below" }).click();
  await page.keyboard.type(" typed here");
  await expect(live(page)).toHaveAttribute("data-same", "1");

  // The caret on its line shows the source; leaving draws it again.
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".cm-content")).toContainText("[sketch:");
  await expect(live(page)).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(paths(page)).toHaveCount(2);
  await other.close();
});

test("Vim moves over a drawn sketch one line at a time, with its number", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "keys");
  await openLive(page, `/?room=sketchvim-${Date.now().toString(16)}`, { vim: true });
  await page.locator(".cm-content").click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("ggdGi");
  await page.keyboard.insertText("one\ntwo");
  await page.keyboard.press("Escape");
  await addSketch(page, [0.5]);
  await page.locator(".cm-line", { hasText: "two" }).click();
  await page.keyboard.type("Go");
  await page.keyboard.insertText(Array.from({ length: 60 }, (_, i) => `row ${i}`).join("\n"));
  await page.keyboard.press("Escape");
  await page.keyboard.type("gg");
  await expect.poll(() => caretLine(page)).toBe(1);
  for (const [key, line] of [["j", 2], ["j", 3], ["j", 4], ["j", 5], ["k", 4], ["k", 3], ["k", 2], ["k", 1], ["2j", 3], ["j", 4], ["3k", 1]] as const) {
    await page.keyboard.type(key);
    await expect.poll(() => caretLine(page), { message: `${key} to ${line}` }).toBe(line);
  }
  // Numbers sit at the top of their own line.
  const gap = await page.evaluate(() => {
    const numbers = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")]
      .filter((el) => el.getBoundingClientRect().height > 100);
    const sketch = document.querySelector(".cm-sketch-widget")!.getBoundingClientRect();
    return numbers.map((el) => Math.abs(el.getBoundingClientRect().top - sketch.top));
  });
  expect(gap.length).toBeGreaterThan(0);
  expect(Math.min(...gap)).toBeLessThan(30);
  // To the end and back leaves the pane where it was.
  await page.keyboard.type("G");
  await expect.poll(() => caretLine(page)).toBeGreaterThan(60);
  await expect(page.locator(".cm-fat-cursor").first()).toBeInViewport();
  await page.keyboard.type("gg");
  await expect.poll(() => page.locator(".cm-scroller").evaluate((el) => el.scrollTop)).toBeLessThan(12);
  await page.keyboard.type("jjdd");
  await expect(live(page)).toHaveCount(0);
  await page.keyboard.type("p");
  await page.keyboard.type("gg");
  await expect(paths(page)).toHaveCount(1);
});
